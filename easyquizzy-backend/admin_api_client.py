"""
admin_api_client.py

Thin client for calling the Admin Console's public API. Used to fetch
approved questions for Quiz/Practice, Battle and Daily GK, now that the
old local admin panel (which used to fill our local `question_bank`
table) has been removed.

Env vars needed (add to .env, and to Render's Environment tab for the
live deployment):
    ADMIN_API_BASE_URL=http://localhost:8000
    ADMIN_API_KEY=eql_live_...

Note: On Render's free plan the Admin Console sleeps when idle and takes
~2 minutes to wake up. During that time requests return 502/503/504 or
fail to connect. `_request_with_retry` waits and retries so the caller
doesn't see that error.
"""

import os
import time

import httpx
from dotenv import load_dotenv

load_dotenv()

ADMIN_API_BASE_URL = os.getenv("ADMIN_API_BASE_URL", "").rstrip("/")
ADMIN_API_KEY = os.getenv("ADMIN_API_KEY", "")

# Statuses that mean "service is waking up / temporarily unavailable".
RETRY_STATUS = {502, 503, 504}

# Cold start is ~2 minutes, so keep a little buffer above that.
DEFAULT_MAX_WAIT = 130  # seconds, total time budget for retries
DEFAULT_DELAY = 15      # seconds between attempts


def _require_config():
    if not ADMIN_API_BASE_URL or not ADMIN_API_KEY:
        raise RuntimeError("ADMIN_API_BASE_URL / ADMIN_API_KEY not configured in .env")


def _request_with_retry(
    method: str,
    url: str,
    *,
    max_wait: float = DEFAULT_MAX_WAIT,
    delay: float = DEFAULT_DELAY,
    retry_on_read_timeout: bool = True,
    **kwargs,
) -> httpx.Response:
    """
    Sends the request; if the Admin Console is asleep (502/503/504 or
    connection error), waits and tries again until `max_wait` seconds
    have passed.

    - 4xx errors (bad API key, bad params, not found) are NOT retried;
      they raise httpx.HTTPStatusError immediately.
    - retry_on_read_timeout=False should be used for non-idempotent
      calls (POST) so work is not accidentally started twice.
    """
    retry_exceptions = [httpx.ConnectError, httpx.ConnectTimeout]
    if retry_on_read_timeout:
        retry_exceptions.append(httpx.ReadTimeout)
    retry_exceptions = tuple(retry_exceptions)

    deadline = time.monotonic() + max_wait
    last_error = None

    while True:
        try:
            resp = httpx.request(method, url, **kwargs)
            if resp.status_code not in RETRY_STATUS:
                resp.raise_for_status()  # 4xx / 500 etc. raise right away
                return resp
            last_error = f"HTTP {resp.status_code}"
        except retry_exceptions as e:
            last_error = repr(e)

        if time.monotonic() + delay >= deadline:
            break
        time.sleep(delay)

    raise RuntimeError(
        f"Admin service did not wake up in time (last error: {last_error})"
    )


def fetch_questions(topic: str = None, difficulty: int = None, limit: int = 10,
                    subject: str = None, grade: str = None, chapter: str = None,
                    qtype: str = None, seed: str = None):
    """
    GET /api/public/v1/questions
    include_answers=true so each option carries is_correct and the question
    carries its explanation. This app (not the admin console) owns the
    scoring/IRT/XP logic.

    Filters (all optional, all exact-match on the Admin Console's taxonomy):
        topic    old filter: a subject or chapter name/code ("Science", "GK", "Math")
        subject  subject code or name, comma separated ("HISTORY,GK")
        grade    "G6" / "6" / "Grade 6"
        chapter  chapter name or code
        qtype    default on the admin side is single-answer types only
        seed     same seed -> same order (used so Daily GK is stable for a day)

    Returns a list of dicts shaped like:
        {id, qtype, stem, difficulty, bloom_level, explanation,
         subject, subject_code, grades, chapter,
         options: [{id, label, content, is_correct}, ...]}

    Raises on failure - callers should catch and turn it into an
    HTTPException with a clear message.
    """
    _require_config()

    params = {"limit": limit, "include_answers": "true"}
    for key, value in (("topic", topic), ("subject", subject), ("grade", grade),
                       ("chapter", chapter), ("qtype", qtype), ("seed", seed)):
        if value:
            params[key] = value
    if difficulty is not None:
        params["difficulty_min"] = difficulty
        params["difficulty_max"] = difficulty

    resp = _request_with_retry(
        "GET",
        f"{ADMIN_API_BASE_URL}/api/public/v1/questions",
        headers={"X-API-Key": ADMIN_API_KEY},
        params=params,
        timeout=60,
    )
    return resp.json()["questions"]


# Subjects / classes / chapters that really have questions. Cached for a few
# minutes so the app screens don't wait on the Admin Console every time.
_CATALOG_TTL = 300  # seconds
_catalog_cache = {"at": 0.0, "data": None}


def fetch_catalog(force: bool = False):
    """GET /api/public/v1/catalog -> {subjects: [...], grades: [...], chapters: [...]}"""
    _require_config()
    now = time.monotonic()
    if not force and _catalog_cache["data"] is not None and now - _catalog_cache["at"] < _CATALOG_TTL:
        return _catalog_cache["data"]

    resp = _request_with_retry(
        "GET",
        f"{ADMIN_API_BASE_URL}/api/public/v1/catalog",
        headers={"X-API-Key": ADMIN_API_KEY},
        timeout=60,
    )
    _catalog_cache["data"] = resp.json()
    _catalog_cache["at"] = now
    return _catalog_cache["data"]


def fetch_question_detail(question_id: str):
    """
    GET /api/public/v1/questions/{question_id}?include_answers=true
    Returns the question WITH is_correct on options AND the explanation.
    (The list endpoint doesn't return explanation; only this one does.)
    """
    _require_config()

    resp = _request_with_retry(
        "GET",
        f"{ADMIN_API_BASE_URL}/api/public/v1/questions/{question_id}",
        headers={"X-API-Key": ADMIN_API_KEY},
        params={"include_answers": "true"},
        timeout=60,
    )
    return resp.json()


def generate_gk_questions(count: int = 10):
    """
    POST /api/public/v1/generate-gk
    Triggers AI to generate `count` new GK questions, force-approved, no
    human review. Returns {"inserted": N, "question_ids": [...]}.

    Retries only when the service is clearly not up yet (502/503/504 or
    connect errors), with a shorter budget, and never on ReadTimeout,
    because the server may already have started generating and a repeat
    call would create duplicate questions.
    """
    _require_config()

    resp = _request_with_retry(
        "POST",
        f"{ADMIN_API_BASE_URL}/api/public/v1/generate-gk",
        max_wait=45,
        retry_on_read_timeout=False,
        headers={"X-API-Key": ADMIN_API_KEY},
        params={"count": count},
        timeout=120,  # generating + verifying 10 questions can take a while
    )
    return resp.json()


def normalize_question(q: dict) -> dict:
    """
    Converts an admin-console question (options carry is_correct as a flag)
    into the shape our quiz/battle code expects internally: a plain list
    of option strings + a correct_index integer.

    correct_index is None unless there is EXACTLY ONE correct option. Callers
    must skip such questions (the app can only show single-answer questions).
    """
    options = q.get("options", [])
    option_texts = [opt.get("content", "") for opt in options]
    correct = [i for i, opt in enumerate(options) if opt.get("is_correct")]
    correct_index = correct[0] if len(correct) == 1 else None

    return {
        "id": q["id"],
        "question": q.get("stem", ""),
        "options": option_texts,
        "correct_index": correct_index,
        "difficulty": q.get("difficulty"),
        "explanation": q.get("explanation"),
        # the question's REAL subject, as stored in the Admin Console
        "topic": q.get("subject"),
        "subject": q.get("subject"),
        "subject_code": q.get("subject_code"),
        "chapter": q.get("chapter"),
        "grades": q.get("grades") or [],
    }


def is_usable(norm: dict) -> bool:
    """True if the app can show this question: exactly one correct option, 2+ options."""
    return norm["correct_index"] is not None and len(norm["options"]) >= 2