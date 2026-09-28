from fastapi import APIRouter, HTTPException, Depends, Header
from pydantic import BaseModel
from typing import List, Optional
from database import get_db
from routers.auth import verify_token
from admin_api_client import fetch_questions, normalize_question
import uuid
import json
from datetime import datetime
import math

router = APIRouter(prefix="/quiz", tags=["quiz"])

def get_current_user(authorization: str = Header(...)):
    token = authorization.replace("Bearer ", "")
    return verify_token(token)

# ─── Models ───────────────────────────────────────────────
class StartExamRequest(BaseModel):
    exam_type: str = "general"
    topic: Optional[str] = None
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

def update_theta(theta, a, b, c, correct):
    p = p3pl(theta, a, b, c)
    return theta + 0.3 * (int(correct) - p)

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
    cur = db.cursor()
    ensure_snapshot_column(cur)

    # User's skill profile is still ours — Admin Console knows nothing about this user.
    cur.execute("SELECT theta FROM public.user_skill_profile WHERE user_id = %s LIMIT 1", (user["sub"],))
    theta_row = cur.fetchone()
    theta = float(theta_row[0]) if theta_row else 0.0

    # Questions now come from the Admin Console's public API — our local
    # question_bank table stopped being filled once the old local admin
    # panel was removed.
    try:
        raw_questions = fetch_questions(topic=body.topic, limit=body.num_questions)
    except Exception as e:
        cur.close()
        raise HTTPException(status_code=502, detail=f"Could not fetch questions from admin service: {e}")

    if not raw_questions:
        cur.close()
        raise HTTPException(status_code=404, detail="No questions found. Please add approved questions in the Admin Console first.")

    questions = [normalize_question(q) for q in raw_questions]

    attempt_id = str(uuid.uuid4())
    started_at = datetime.utcnow()

    cur.execute("""
        INSERT INTO public.exam_attempts
        (id, user_id, exam_type, topic, num_questions, duration_seconds, status, started_at, questions_snapshot)
        VALUES (%s, %s, %s, %s, %s, %s, 'in_progress', %s, %s::jsonb)
    """, (attempt_id, user["sub"], body.exam_type, body.topic, len(questions),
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
                "id": q["id"], "topic": body.topic, "difficulty": q["difficulty"],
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

    # Get user theta
    cur.execute("SELECT theta FROM public.user_skill_profile WHERE user_id = %s LIMIT 1", (user["sub"],))
    theta_row = cur.fetchone()
    theta = float(theta_row[0]) if theta_row else 0.0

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

        topic_key = q.get("topic") or (body.answers and "General") or "General"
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

    cur.execute("""
        INSERT INTO public.user_stats (user_id, xp, level, current_streak, longest_streak, weekly_xp, league)
        VALUES (%s, %s, 1, 1, 1, %s, 'bronze')
        ON CONFLICT (user_id) DO UPDATE
        SET xp = user_stats.xp + %s,
            weekly_xp = user_stats.weekly_xp + %s,
            level = GREATEST(1, (user_stats.xp + %s) / 100 + 1),
            last_active_date = CURRENT_DATE
    """, (user["sub"], xp_earned, xp_earned, xp_earned, xp_earned, xp_earned))

    db.commit()

    cur.execute("SELECT xp, level, current_streak FROM public.user_stats WHERE user_id = %s", (user["sub"],))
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
                "level": updated_stats[1] if updated_stats else 1
            }
        }
    }