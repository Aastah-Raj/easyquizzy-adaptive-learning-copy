from fastapi import APIRouter, HTTPException, Depends, Header
from pydantic import BaseModel
from typing import List, Optional
from database import get_db
from routers.auth import verify_token
from admin_api_client import fetch_questions, normalize_question, is_usable, fetch_catalog
from progress import award_xp
import uuid
import json
import logging
from datetime import datetime
import math

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/quiz", tags=["quiz"])

def get_current_user(authorization: str = Header(...)):
    token = authorization.replace("Bearer ", "")
    return verify_token(token)

# ─── Models ───────────────────────────────────────────────
class StartExamRequest(BaseModel):
    exam_type: str = "general"
    topic: Optional[str] = None      # old field: a subject name such as "Science" (still works)
    subject: Optional[str] = None    # NEW: subject code or name, e.g. "HISTORY"
    grade: Optional[str] = None      # NEW: class, e.g. "G7" or "7"
    chapter: Optional[str] = None    # NEW: chapter name, e.g. "Rivers"
    num_questions: int = 10
    duration_seconds: int = 300

class AnswerItem(BaseModel):
    question_id: str
    selected_index: Optional[int] = None
    time_ms: int = 0

class SubmitExamRequest(BaseModel):
    attempt_id: str
    answers: List[AnswerItem]

# ─── IRT 3PL scoring ──────────────────────────────────────
def p3pl(theta, a, b, c):
    return c + (1 - c) / (1 + math.exp(-a * (theta - b)))

THETA_MIN, THETA_MAX = -4.0, 4.0   # normal IRT ability range

def clamp_theta(theta):
    return max(THETA_MIN, min(THETA_MAX, theta))

def update_theta(theta, a, b, c, correct):
    p = p3pl(theta, a, b, c)
    return clamp_theta(theta + 0.3 * (int(correct) - p))

# ─── Helper: make sure the snapshot column exists ─────────
# We save the exact questions (with correct answers) we showed the student
# at /start into this JSONB column, so /submit can score WITHOUT calling
# the Admin Console again — faster, and still works if that service is
# briefly unreachable at submit time.
def ensure_snapshot_column(cur):
    cur.execute("ALTER TABLE public.exam_attempts ADD COLUMN IF NOT EXISTS questions_snapshot JSONB")

# ─── Start Exam ───────────────────────────────────────────
@router.post("/start")
def start_exam(body: StartExamRequest, user=Depends(get_current_user), db=Depends(get_db)):
    # IMPORTANT: fetch questions BEFORE touching the DB.
    # If the Admin Console is asleep, fetch_questions may wait up to ~2 min
    # (retrying). We must not hold a DB transaction / table lock
    # (ALTER TABLE below) during that wait.
    try:
        raw_questions = fetch_questions(
            topic=body.topic, subject=body.subject, grade=body.grade,
            chapter=body.chapter, limit=body.num_questions,
        )
    except Exception as e:
        logger.warning("Admin service fetch failed: %r", e)
        raise HTTPException(
            status_code=503,
            detail="Questions service is waking up. Please try again in a minute."
        )

    if not raw_questions:
        raise HTTPException(status_code=404, detail="No questions found. Please add approved questions in the Admin Console first.")

    questions = [normalize_question(q) for q in raw_questions]
    # drop anything the app cannot show (no / several correct answers)
    questions = [q for q in questions if is_usable(q)]
    if not questions:
        raise HTTPException(status_code=404, detail="No usable questions found for this selection.")
    # topic = the question's REAL subject from the Admin Console (not just what was tapped)
    selected = body.subject or body.topic or "General"
    for q in questions:
        q["topic"] = q.get("subject") or selected

    cur = db.cursor()
    ensure_snapshot_column(cur)

    # User's skill profile is still ours — Admin Console knows nothing about this user.
    cur.execute("SELECT theta FROM public.user_skill_profile WHERE user_id = %s LIMIT 1", (user["sub"],))
    theta_row = cur.fetchone()
    theta = float(theta_row[0]) if theta_row else 0.0

    attempt_id = str(uuid.uuid4())
    started_at = datetime.utcnow()

    cur.execute("""
        INSERT INTO public.exam_attempts
        (id, user_id, exam_type, topic, num_questions, duration_seconds, status, started_at, questions_snapshot)
        VALUES (%s, %s, %s, %s, %s, %s, 'in_progress', %s, %s::jsonb)
    """, (attempt_id, user["sub"], body.exam_type, selected, len(questions),
          body.duration_seconds, started_at, json.dumps(questions)))
    db.commit()
    cur.close()

    return {
        "attempt": {
            "id": attempt_id,
            "duration_seconds": body.duration_seconds,
            "num_questions": len(questions),
            "started_at": started_at.isoformat()
        },
        "questions": [
            {
                "id": q["id"], "topic": q["topic"], "chapter": q.get("chapter"), "difficulty": q["difficulty"],
                "question": q["question"], "options": q["options"]
            }
            for q in questions
        ]
    }

# ─── Submit Exam ──────────────────────────────────────────
@router.post("/submit")
def submit_exam(body: SubmitExamRequest, user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    ensure_snapshot_column(cur)

    # Verify attempt belongs to user, and pull the snapshot we saved at /start
    cur.execute("""
        SELECT id, started_at, questions_snapshot FROM public.exam_attempts
        WHERE id = %s AND user_id = %s AND status = 'in_progress'
    """, (body.attempt_id, user["sub"]))
    attempt = cur.fetchone()
    if not attempt:
        cur.close()
        raise HTTPException(status_code=404, detail="Attempt not found or already submitted")

    snapshot = attempt[2] or []
    # Same lookup shape the old local-DB query used to give us
    questions = {q["id"]: q for q in snapshot}

    # Get user theta (clamped, so an old out-of-range value in the DB cannot keep growing)
    cur.execute("SELECT theta FROM public.user_skill_profile WHERE user_id = %s LIMIT 1", (user["sub"],))
    theta_row = cur.fetchone()
    theta = clamp_theta(float(theta_row[0])) if theta_row else 0.0

    score = 0
    total = len(body.answers)
    topic_stats = {}
    review = []
    total_time = 0

    for ans in body.answers:
        q = questions.get(ans.question_id)
        if not q:
            continue

        correct_index = q["correct_index"]
        difficulty = q["difficulty"]
        is_correct = ans.selected_index == correct_index
        if is_correct:
            score += 1

        # Admin Console's public API doesn't expose IRT parameters (a/b/c)
        # yet, so we fall back to neutral defaults — same as before when
        # irt_a/b/c were NULL in the old local table.
        a, b, c = 1.0, 0.0, 0.25
        theta = update_theta(theta, a, b, c, is_correct)

        topic_key = q.get("topic") or "General"
        if topic_key not in topic_stats:
            topic_stats[topic_key] = {"correct": 0, "total": 0}
        topic_stats[topic_key]["total"] += 1
        if is_correct:
            topic_stats[topic_key]["correct"] += 1

        total_time += ans.time_ms

        review.append({
            "question_id": q["id"],
            "question": q["question"],
            "options": q["options"],
            "correct_index": correct_index,
            "selected_index": ans.selected_index,
            "is_correct": is_correct,
            "explanation": q.get("explanation"),
            "topic": topic_key,
            "difficulty": difficulty
        })

        cur.execute("""
            INSERT INTO public.responses
            (id, attempt_id, question_id, selected_index, is_correct, time_ms, difficulty, user_id)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        """, (str(uuid.uuid4()), body.attempt_id, q["id"], ans.selected_index, is_correct, ans.time_ms, difficulty, user["sub"]))

    accuracy = score / total if total > 0 else 0
    avg_time_ms = total_time // total if total > 0 else 0

    cur.execute("""
        UPDATE public.exam_attempts
        SET status = 'submitted', score = %s, total = %s, accuracy = %s,
            theta = %s, avg_time_ms = %s, submitted_at = NOW()
        WHERE id = %s
    """, (score, total, accuracy, theta, avg_time_ms, body.attempt_id))

    cur.execute("""
        INSERT INTO public.user_skill_profile (user_id, theta, attempts, accuracy)
        VALUES (%s, %s, 1, %s)
        ON CONFLICT (user_id) DO UPDATE
        SET theta = %s,
            attempts = user_skill_profile.attempts + 1,
            accuracy = (user_skill_profile.accuracy + %s) / 2
    """, (user["sub"], theta, accuracy, theta, accuracy))

    xp_earned = score * 10 + (20 if accuracy >= 0.8 else 0)

    # XP + streak + level + league in one place (progress.py)
    award_xp(cur, user["sub"], xp_earned)

    db.commit()

    cur.execute("SELECT xp, level, current_streak, league FROM public.user_stats WHERE user_id = %s", (user["sub"],))
    updated_stats = cur.fetchone()
    cur.close()

    topic_breakdown = [
        {
            "topic": topic_key,
            "correct": stats["correct"],
            "total": stats["total"],
            "accuracy": stats["correct"] / stats["total"] if stats["total"] > 0 else 0,
            "mastery_theta": None
        }
        for topic_key, stats in topic_stats.items()
    ]

    return {
        "attempt": {
            "id": body.attempt_id,
            "score": score,
            "total": total,
            "accuracy": accuracy,
            "theta": theta,
            "avg_time_ms": avg_time_ms
        },
        "review": review,
        "topicBreakdown": topic_breakdown,
        "skill": {"theta": theta, "attempts": 1, "accuracy": accuracy},
        "gamification": {
            "xp_earned": xp_earned,
            "new_badges": [],
            "stats": {
                "current_streak": updated_stats[2] if updated_stats else 0,
                "level": updated_stats[1] if updated_stats else 1,
                "xp": updated_stats[0] if updated_stats else 0,
                "league": updated_stats[3] if updated_stats else "bronze"
            }
        }
    }


# ─── Catalog: which subjects / classes / chapters really have questions ───
# The app draws its filter chips from this, so a chip never leads to an empty list.
@router.get("/catalog")
def quiz_catalog(user=Depends(get_current_user)):
    try:
        return fetch_catalog()
    except Exception as e:
        logger.warning("Admin service catalog failed: %r", e)
        raise HTTPException(
            status_code=503,
            detail="Questions service is waking up. Please try again in a minute."
        )


# ─── History: list of this user's finished tests ──────────────────────────
@router.get("/history")
def quiz_history(limit: int = 50, offset: int = 0, user=Depends(get_current_user), db=Depends(get_db)):
    limit = max(1, min(limit, 100))
    cur = db.cursor()
    try:
        cur.execute("""
            SELECT id, exam_type, topic, num_questions, score, total, accuracy, submitted_at
            FROM public.exam_attempts
            WHERE user_id = %s AND status = 'submitted'
            ORDER BY submitted_at DESC NULLS LAST
            LIMIT %s OFFSET %s
        """, (user["sub"], limit, offset))
        rows = cur.fetchall()
        cur.execute("""
            SELECT COUNT(*) FROM public.exam_attempts WHERE user_id = %s AND status = 'submitted'
        """, (user["sub"],))
        total = cur.fetchone()[0]
    finally:
        cur.close()

    return {
        "total": total,
        "attempts": [
            {
                "id": str(r[0]), "exam_type": r[1], "topic": r[2], "num_questions": r[3],
                "score": r[4], "total": r[5],
                "accuracy": float(r[6]) if r[6] is not None else None,
                "submitted_at": r[7].isoformat() if r[7] else None,
            }
            for r in rows
        ],
    }


# ─── History: one past test, question by question ─────────────────────────
# Built from the snapshot saved at /start (questions + correct answers + explanation)
# and the answers saved at /submit (responses table).
@router.get("/attempt/{attempt_id}")
def quiz_attempt_detail(attempt_id: str, user=Depends(get_current_user), db=Depends(get_db)):
    try:
        uuid.UUID(attempt_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Attempt not found")

    cur = db.cursor()
    try:
        cur.execute("""
            SELECT id, exam_type, topic, num_questions, duration_seconds, score, total,
                   accuracy, avg_time_ms, started_at, submitted_at, questions_snapshot, status
            FROM public.exam_attempts WHERE id = %s AND user_id = %s
        """, (attempt_id, user["sub"]))
        a = cur.fetchone()
        if not a:
            raise HTTPException(status_code=404, detail="Attempt not found")

        cur.execute("""
            SELECT question_id, selected_index, is_correct, time_ms
            FROM public.responses WHERE attempt_id = %s AND user_id = %s
        """, (attempt_id, user["sub"]))
        answered = {str(r[0]): r for r in cur.fetchall()}
    finally:
        cur.close()

    review = []
    for q in (a[11] or []):
        resp = answered.get(str(q["id"]))
        review.append({
            "question_id": q["id"],
            "question": q["question"],
            "options": q["options"],
            "correct_index": q["correct_index"],
            "selected_index": resp[1] if resp else None,
            "is_correct": bool(resp[2]) if resp else False,
            "time_ms": resp[3] if resp else None,
            "explanation": q.get("explanation"),
            "topic": q.get("topic"),
            "chapter": q.get("chapter"),
            "difficulty": q.get("difficulty"),
        })

    return {
        "attempt": {
            "id": str(a[0]), "exam_type": a[1], "topic": a[2], "num_questions": a[3],
            "duration_seconds": a[4], "score": a[5], "total": a[6],
            "accuracy": float(a[7]) if a[7] is not None else None,
            "avg_time_ms": a[8],
            "started_at": a[9].isoformat() if a[9] else None,
            "submitted_at": a[10].isoformat() if a[10] else None,
            "status": a[12],
        },
        "review": review,
    }