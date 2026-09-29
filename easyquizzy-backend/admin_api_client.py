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
"""

import os
import httpx
from dotenv import load_dotenv

load_dotenv()

ADMIN_API_BASE_URL = os.getenv("ADMIN_API_BASE_URL", "").rstrip("/")
ADMIN_API_KEY = os.getenv("ADMIN_API_KEY", "")


def _require_config():
    if not ADMIN_API_BASE_URL or not ADMIN_API_KEY:
        raise RuntimeError("ADMIN_API_BASE_URL / ADMIN_API_KEY not configured in .env")


def fetch_questions(topic: str = None, difficulty: int = None, limit: int = 10):
    """
    GET /api/public/v1/questions
    include_answers=true so each option carries is_correct — this app
    (not the admin console) owns the scoring/IRT/XP logic.

    Returns a list of dicts shaped like:
        {id, qtype, stem, difficulty, bloom_level,
         options: [{id, label, content, is_correct}, ...]}

    Raises on failure — callers should catch and turn it into an
    HTTPException with a clear message.
    """
    _require_config()

    params = {"limit": limit, "include_answers": "true"}
    if topic:
        params["topic"] = topic
    if difficulty is not None:
        params["difficulty_min"] = difficulty
        params["difficulty_max"] = difficulty

    resp = httpx.get(
        f"{ADMIN_API_BASE_URL}/api/public/v1/questions",
        headers={"X-API-Key": ADMIN_API_KEY},
        params=params,
        timeout=60,
    )
    resp.raise_for_status()
    return resp.json()["questions"]


def fetch_question_detail(question_id: str):
    """
    GET /api/public/v1/questions/{question_id}?include_answers=true
    Returns the question WITH is_correct on options AND the explanation.
    (The list endpoint doesn't return explanation; only this one does.)
    """
    _require_config()

    resp = httpx.get(
        f"{ADMIN_API_BASE_URL}/api/public/v1/questions/{question_id}",
        headers={"X-API-Key": ADMIN_API_KEY},
        params={"include_answers": "true"},
        timeout=60,
    )
    resp.raise_for_status()
    return resp.json()


def generate_gk_questions(count: int = 10):
    """
    POST /api/public/v1/generate-gk
    Triggers AI to generate `count` new GK questions, force-approved, no
    human review. Returns {"inserted": N, "question_ids": [...]}.
    """
    _require_config()

    resp = httpx.post(
        f"{ADMIN_API_BASE_URL}/api/public/v1/generate-gk",
        headers={"X-API-Key": ADMIN_API_KEY},
        params={"count": count},
        timeout=120,  # generating + verifying 10 questions can take a while
    )
    resp.raise_for_status()
    return resp.json()


def normalize_question(q: dict) -> dict:
    """
    Converts an admin-console question (options carry is_correct as a flag)
    into the shape our quiz/battle code expects internally: a plain list
    of option strings + a correct_index integer.
    """
    options = q.get("options", [])
    option_texts = []
    correct_index = None

    for i, opt in enumerate(options):
        option_texts.append(opt.get("content", ""))
        if opt.get("is_correct"):
            correct_index = i

    return {
        "id": q["id"],
        "question": q.get("stem", ""),
        "options": option_texts,
        "correct_index": correct_index,
        "difficulty": q.get("difficulty"),
        "explanation": q.get("explanation"),
        "topic": None,
    }