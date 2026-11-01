"""
admin_api_client.py

Thin client for calling the Admin Console's public API. Used to fetch
approved questions for Quiz/Practice, Battle and Daily GK, now that the
old local admin panel (which used to fill our local `question_bank`
table) has been removed.

Env vars needed (add to .env, and to Render's Environment tab for the
live deployment):
    ADMIN_API_BASE_URL=http://localhost:8000
    ADMIN_API_KEY=eql_live_...        only the FALLBACK key now (see SCHOOLS below)

SCHOOLS (new): every function takes an optional `api_key`. The routers pass the key of the STUDENT'S SCHOOL
(school_service.load_school), so each school only ever sees its own workspace's questions and exams.
There is NO silent fallback: a call without a school key fails, so a forgotten key can never read another school's
workspace. (For a short migration period you can set ALLOW_ADMIN_KEY_FALLBACK=true to use ADMIN_API_KEY again.)
ADMIN_API_KEY is now only used once, to create the "Default School" (migrations.py).
The caches (catalog, exam list, exam papers) are kept PER KEY, so one school never gets another school's data.

Note: On Render's free plan the Admin Console sleeps when idle and takes
~2 minutes to wake up. During that time requests return 502/503/504 or
fail to connect. `_request_with_retry` waits and retries so the caller
doesn't see that error.

Exams: the key needs the scopes read:assessments and read:answers.
    fetch_assessments()                  the published exams (cached 30 s)
    fetch_assessment(id)                 one exam, always fresh (its window state must be exact)
    fetch_assessment_paper(id, hash)     the exam's questions WITH correct answers. Cached for 2 minutes and only while
                                         the paper's hash is the same, and only ONE request goes to the Admin Console even
                                         if 200 students start at the same moment.
"""

import hashlib
import os
import threading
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


def _key(api_key: str = None) -> str:
    """The key to use: the school's key. ADMIN_API_KEY only when ALLOW_ADMIN_KEY_FALLBACK=true."""
    if api_key:
        return api_key
    if os.getenv("ALLOW_ADMIN_KEY_FALLBACK", "").strip().lower() == "true" and ADMIN_API_KEY:
        return ADMIN_API_KEY
    raise RuntimeError("No school key was given to the Admin Console client")


def _cache_id(api_key: str = None) -> str:
    """Caches are kept per key. Only a short hash of the key is used as the cache name."""
    return hashlib.sha256(_key(api_key).encode()).hexdigest()[:16]


def _require_config(api_key: str = None):
    if not ADMIN_API_BASE_URL or not _key(api_key):
        raise RuntimeError("ADMIN_API_BASE_URL / an Admin Console API key is not configured")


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
                    qtype: str = None, seed: str = None, api_key: str = None):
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
        api_key  the key of the student's school (required: there is no default key)

    Returns a list of dicts shaped like:
        {id, qtype, stem, difficulty, bloom_level, explanation,
         subject, subject_code, grades, chapter,
         options: [{id, label, content, is_correct}, ...]}

    Raises on failure - callers should catch and turn it into an
    HTTPException with a clear message.
    """
    _require_config(api_key)

    params = {"limit": limit, "include_answers": "true"}
    for k, value in (("topic", topic), ("subject", subject), ("grade", grade),
                     ("chapter", chapter), ("qtype", qtype), ("seed", seed)):
        if value:
            params[k] = value
    if difficulty is not None:
        params["difficulty_min"] = difficulty
        params["difficulty_max"] = difficulty

    resp = _request_with_retry(
        "GET",
        f"{ADMIN_API_BASE_URL}/api/public/v1/questions",
        headers={"X-API-Key": _key(api_key)},
        params=params,
        timeout=60,
    )
    return resp.json()["questions"]


# Subjects / classes / chapters that really have questions. Cached for a few
# minutes so the app screens don't wait on the Admin Console every time.
# One cache per key (= per school).
_CATALOG_TTL = 300  # seconds
_catalog_cache: dict = {}   # cache_id -> {"at": float, "data": dict}


def fetch_catalog(force: bool = False, api_key: str = None):
    """GET /api/public/v1/catalog -> {subjects: [...], grades: [...], chapters: [...]}"""
    _require_config(api_key)
    cid = _cache_id(api_key)
    now = time.monotonic()
    ent = _catalog_cache.get(cid)
    if not force and ent is not None and now - ent["at"] < _CATALOG_TTL:
        return ent["data"]

    resp = _request_with_retry(
        "GET",
        f"{ADMIN_API_BASE_URL}/api/public/v1/catalog",
        headers={"X-API-Key": _key(api_key)},
        timeout=60,
    )
    _catalog_cache[cid] = {"at": now, "data": resp.json()}
    return _catalog_cache[cid]["data"]


# ─── Exams ────────────────────────────────────────────────────
_ASSESSMENT_LIST_TTL = 30   # seconds: the list on the Home screen may be this old
_assessment_list_cache: dict = {}   # cache_id -> {"at": float, "data": list}


def fetch_assessments(force: bool = False, api_key: str = None):
    """GET /api/public/v1/assessments -> the PUBLISHED exams whose paper is complete (ended ones are left out).
    Each has: id, name, question_count, duration_minutes, marking_*, negative_marking, randomize_*, allow_review,
    show_correct_after, opens_at, closes_at, state (upcoming|open|ended), server_time, paper_hash, session{...}."""
    _require_config(api_key)
    cid = _cache_id(api_key)
    now = time.monotonic()
    ent = _assessment_list_cache.get(cid)
    if not force and ent is not None and now - ent["at"] < _ASSESSMENT_LIST_TTL:
        return ent["data"]

    resp = _request_with_retry(
        "GET",
        f"{ADMIN_API_BASE_URL}/api/public/v1/assessments",
        headers={"X-API-Key": _key(api_key)},
        timeout=60,
    )
    _assessment_list_cache[cid] = {"at": now, "data": resp.json()}
    return _assessment_list_cache[cid]["data"]


def fetch_assessment(assessment_id: str, api_key: str = None):
    """GET /api/public/v1/assessments/{id}. NOT cached: when an exam is open or not must be exact.
    Raises httpx.HTTPStatusError with status 404 if the exam is not published (or not this tenant's)."""
    _require_config(api_key)
    resp = _request_with_retry(
        "GET",
        f"{ADMIN_API_BASE_URL}/api/public/v1/assessments/{assessment_id}",
        headers={"X-API-Key": _key(api_key)},
        timeout=60,
    )
    return resp.json()


_PAPER_TTL = 120      # seconds
_PAPER_MAX = 50       # exams kept in memory
_paper_cache: dict = {}   # (cache_id, assessment_id) -> {"hash": str, "at": float, "data": dict}
_paper_locks: dict = {}   # (cache_id, assessment_id) -> Lock (one fetch at a time per exam and school)


def fetch_assessment_paper(assessment_id: str, paper_hash: str = None, api_key: str = None):
    """GET /api/public/v1/assessments/{id}/questions?include_answers=true
    -> {"assessment": {...paper_hash...}, "questions": [...with is_correct and explanation...], "total": n}

    If paper_hash is given, a copy fetched less than _PAPER_TTL seconds ago with the SAME hash is reused. 200 students
    starting at the same moment cause ONE request to the Admin Console (the others wait for it, then use the copy).
    The copy is kept per school key, so schools never share a paper.
    Raises httpx.HTTPStatusError (404 not published, 409 not open / paper not complete) like the other calls."""
    _require_config(api_key)
    ckey = (_cache_id(api_key), assessment_id)

    def fresh():
        ent = _paper_cache.get(ckey)
        if ent and paper_hash and ent["hash"] == paper_hash and time.monotonic() - ent["at"] < _PAPER_TTL:
            return ent["data"]
        return None

    hit = fresh()
    if hit is not None:
        return hit

    lock = _paper_locks.setdefault(ckey, threading.Lock())
    with lock:
        hit = fresh()                      # somebody else may have fetched it while we waited for the lock
        if hit is not None:
            return hit
        resp = _request_with_retry(
            "GET",
            f"{ADMIN_API_BASE_URL}/api/public/v1/assessments/{assessment_id}/questions",
            headers={"X-API-Key": _key(api_key)},
            params={"include_answers": "true"},
            timeout=60,
        )
        data = resp.json()
        _paper_cache[ckey] = {
            "hash": (data.get("assessment") or {}).get("paper_hash"), "at": time.monotonic(), "data": data,
        }
        while len(_paper_cache) > _PAPER_MAX:              # keep the memory small: drop the oldest
            oldest = min(_paper_cache, key=lambda k: _paper_cache[k]["at"])
            _paper_cache.pop(oldest, None)
        return data


def fetch_question_detail(question_id: str, api_key: str = None):
    """
    GET /api/public/v1/questions/{question_id}?include_answers=true
    Returns the question WITH is_correct on options AND the explanation.
    (The list endpoint doesn't return explanation; only this one does.)
    """
    _require_config(api_key)

    resp = _request_with_retry(
        "GET",
        f"{ADMIN_API_BASE_URL}/api/public/v1/questions/{question_id}",
        headers={"X-API-Key": _key(api_key)},
        params={"include_answers": "true"},
        timeout=60,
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