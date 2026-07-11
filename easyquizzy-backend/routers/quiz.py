from fastapi import APIRouter, HTTPException, Depends, Header
from pydantic import BaseModel
from typing import List, Optional
from database import get_db
from routers.auth import verify_token
import uuid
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

# ─── Start Exam ───────────────────────────────────────────
@router.post("/start")
def start_exam(body: StartExamRequest, user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()

    # Get user theta
    cur.execute("SELECT theta FROM public.user_skill_profile WHERE user_id = %s LIMIT 1", (user["sub"],))
    theta_row = cur.fetchone()
    theta = float(theta_row[0]) if theta_row else 0.0

    # Select questions based on topic
    if body.topic:
        cur.execute("""
            SELECT id, topic, difficulty, question, options, irt_a, irt_b, irt_c
            FROM public.question_bank
            WHERE approved = true AND topic ILIKE %s
            ORDER BY RANDOM()
            LIMIT %s
        """, (body.topic, body.num_questions))
    else:
        cur.execute("""
            SELECT id, topic, difficulty, question, options, irt_a, irt_b, irt_c
            FROM public.question_bank
            WHERE approved = true
            ORDER BY RANDOM()
            LIMIT %s
        """, (body.num_questions,))

    questions = cur.fetchall()

    if not questions:
        cur.close()
        raise HTTPException(status_code=404, detail="No questions found. Please add questions first using Admin > Generate.")

    # Create exam attempt with correct status
    attempt_id = str(uuid.uuid4())
    started_at = datetime.utcnow()

    cur.execute("""
        INSERT INTO public.exam_attempts
        (id, user_id, exam_type, topic, num_questions, duration_seconds, status, started_at)
        VALUES (%s, %s, %s, %s, %s, %s, 'in_progress', %s)
    """, (attempt_id, user["sub"], body.exam_type, body.topic, body.num_questions, body.duration_seconds, started_at))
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
                "id": q[0], "topic": q[1], "difficulty": q[2],
                "question": q[3], "options": q[4]
            }
            for q in questions
        ]
    }

# ─── Submit Exam ──────────────────────────────────────────
@router.post("/submit")
def submit_exam(body: SubmitExamRequest, user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()

    # Verify attempt belongs to user
    cur.execute("""
        SELECT id, started_at FROM public.exam_attempts
        WHERE id = %s AND user_id = %s AND status = 'in_progress'
    """, (body.attempt_id, user["sub"]))
    attempt = cur.fetchone()
    if not attempt:
        cur.close()
        raise HTTPException(status_code=404, detail="Attempt not found or already submitted")

    # Get all questions — uuid[] cast zaroori hai warna "uuid = text" error aata hai
    question_ids = [a.question_id for a in body.answers]
    cur.execute("""
        SELECT id, correct_index, topic, difficulty, irt_a, irt_b, irt_c, explanation
        FROM public.question_bank WHERE id = ANY(%s::uuid[])
    """, (question_ids,))
    questions = {q[0]: q for q in cur.fetchall()}

    # Get user theta
    cur.execute("SELECT theta FROM public.user_skill_profile WHERE user_id = %s LIMIT 1", (user["sub"],))
    theta_row = cur.fetchone()
    theta = float(theta_row[0]) if theta_row else 0.0

    # Score answers
    score = 0
    total = len(body.answers)
    topic_stats = {}
    review = []
    total_time = 0

    for ans in body.answers:
        q = questions.get(ans.question_id)
        if not q:
            continue

        q_id, correct_index, topic, difficulty, irt_a, irt_b, irt_c, explanation = q
        is_correct = ans.selected_index == correct_index
        if is_correct:
            score += 1

        # Update theta with IRT
        a = float(irt_a) if irt_a else 1.0
        b = float(irt_b) if irt_b else 0.0
        c = float(irt_c) if irt_c else 0.25
        theta = update_theta(theta, a, b, c, is_correct)

        # Track topic stats
        if topic not in topic_stats:
            topic_stats[topic] = {"correct": 0, "total": 0}
        topic_stats[topic]["total"] += 1
        if is_correct:
            topic_stats[topic]["correct"] += 1

        total_time += ans.time_ms

        # Get question text and options for review
        cur.execute("SELECT question, options FROM public.question_bank WHERE id = %s", (q_id,))
        qdata = cur.fetchone()

        review.append({
            "question_id": q_id,
            "question": qdata[0] if qdata else "",
            "options": qdata[1] if qdata else [],
            "correct_index": correct_index,
            "selected_index": ans.selected_index,
            "is_correct": is_correct,
            "explanation": explanation,
            "topic": topic,
            "difficulty": difficulty
        })

        # Save response — include difficulty and user_id as required by table
        cur.execute("""
            INSERT INTO public.responses
            (id, attempt_id, question_id, selected_index, is_correct, time_ms, difficulty, user_id)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        """, (str(uuid.uuid4()), body.attempt_id, q_id, ans.selected_index, is_correct, ans.time_ms, difficulty, user["sub"]))

    accuracy = score / total if total > 0 else 0
    avg_time_ms = total_time // total if total > 0 else 0

    # Update attempt — use 'submitted' status and 'submitted_at' column
    cur.execute("""
        UPDATE public.exam_attempts
        SET status = 'submitted', score = %s, total = %s, accuracy = %s,
            theta = %s, avg_time_ms = %s, submitted_at = NOW()
        WHERE id = %s
    """, (score, total, accuracy, theta, avg_time_ms, body.attempt_id))

    # Update user skill profile
    cur.execute("""
        INSERT INTO public.user_skill_profile (user_id, theta, attempts, accuracy)
        VALUES (%s, %s, 1, %s)
        ON CONFLICT (user_id) DO UPDATE
        SET theta = %s,
            attempts = user_skill_profile.attempts + 1,
            accuracy = (user_skill_profile.accuracy + %s) / 2
    """, (user["sub"], theta, accuracy, theta, accuracy))

    # XP calculation
    xp_earned = score * 10 + (20 if accuracy >= 0.8 else 0)

    # Update user stats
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

    # Get updated stats
    cur.execute("SELECT xp, level, current_streak FROM public.user_stats WHERE user_id = %s", (user["sub"],))
    updated_stats = cur.fetchone()
    cur.close()

    topic_breakdown = [
        {
            "topic": topic,
            "correct": stats["correct"],
            "total": stats["total"],
            "accuracy": stats["correct"] / stats["total"] if stats["total"] > 0 else 0,
            "mastery_theta": None
        }
        for topic, stats in topic_stats.items()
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