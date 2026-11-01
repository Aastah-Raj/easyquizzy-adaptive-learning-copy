from fastapi import APIRouter, HTTPException, Depends, Header
from pydantic import BaseModel
from typing import List, Optional
from database import get_db
from routers.auth import verify_token
from admin_api_client import fetch_questions, normalize_question, is_usable, fetch_catalog
from progress import award_xp
from school_service import load_school, admin_failure
import uuid
import json
import logging
import math

import psycopg2

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/quiz", tags=["quiz"])

def get_current_user(authorization: str = Header(...)):
    token = authorization.replace("Bearer ", "")
    return verify_token(token)

# ─── Models ───────────────────────────────────────────────
class StartExamRequest(BaseModel):
    exam_type: str = "general"
    topic: Optional[str] = None      # old field: a subject name such as "Science" (still works)
    subject: Optional[str] = None    # subject code or name, e.g. "HISTORY"
    grade: Optional[str] = None      # class, e.g. "G7" or "7"
    chapter: Optional[str] = None    # chapter name, e.g. "Rivers"
    num_questions: int = 10
    duration_seconds: int = 300

class AnswerItem(BaseModel):
    question_id: str
    selected_index: Optional[int] = None
    time_ms: int = 0

class SubmitExamRequest(BaseModel):
    attempt_id: str
    answers: List[AnswerItem]

# ─── Limits (what a client may ask for / get) ─────────────
MAX_QUESTIONS = 50                    # questions in one test
MAX_DURATION_SECONDS = 4 * 3600
MIN_QUESTIONS_FOR_BONUS = 5           # the +20 XP accuracy bonus needs a test of at least this many questions
MAX_TIME_MS = 10 * 60 * 1000          # one question never counts for more than 10 minutes
LATE_GRACE_SECONDS = 60               # a submit later than duration + this gets NO XP (network / slow phone allowance)

# NOTE (exams): this file is PRACTICE. Published exams live in routers/exam.py (addresses /quiz/exam/...), which is
# included at the bottom of this file. Exam attempts are stored in the same exam_attempts table (assessment_id is set),
# so the history and the attempt-detail endpoints below leave them out: an exam's correct answers are shown only by
# /quiz/exam/attempts/{id}/review, when it is safe.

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
# The exact questions (with correct answers) shown at /start are saved in this JSONB column,
# so /submit can score WITHOUT calling the Admin Console again.
# ALTER TABLE takes a lock EVERY time it runs, so it runs once per server start.
# FIX: the "ready" flag is set only AFTER the change is committed (before, a rollback could
# leave the flag True while the column did not exist).
# Better still: run this once by hand and this code never has to do anything:
#   ALTER TABLE public.exam_attempts ADD COLUMN IF NOT EXISTS questions_snapshot JSONB;
_SNAPSHOT_COLUMN_READY = False

def ensure_snapshot_column(db, cur):
    global _SNAPSHOT_COLUMN_READY
    if _SNAPSHOT_COLUMN_READY:
        return
    # migrations.py creates the column at startup. A plain look-up takes no table lock (an ALTER does, even when nothing changes).
    cur.execute("SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' "
                "AND table_name = 'exam_attempts' AND column_name = 'questions_snapshot'")
    if cur.fetchone():
        _SNAPSHOT_COLUMN_READY = True
        return
    cur.execute("ALTER TABLE public.exam_attempts ADD COLUMN IF NOT EXISTS questions_snapshot JSONB")
    db.commit()
    _SNAPSHOT_COLUMN_READY = True

# What a client sends is checked: text fields get a length limit, and exam_type (it goes into the table) a simple format.
def _clean_text(value, field, max_len=60):
    if value is None:
        return None
    v = " ".join(str(value).split())
    if len(v) > max_len:
        raise HTTPException(status_code=400, detail=f"{field} is too long")
    return v or None

# ─── Start Exam ───────────────────────────────────────────
@router.post("/start")
def start_exam(body: StartExamRequest, user=Depends(get_current_user), db=Depends(get_db)):
    num_questions = max(1, min(body.num_questions, MAX_QUESTIONS))
    duration_seconds = max(30, min(body.duration_seconds, MAX_DURATION_SECONDS))
    exam_type = (body.exam_type or "").strip()
    if not exam_type or len(exam_type) > 30 or not exam_type.isprintable() or exam_type.lower() == "assessment":
        raise HTTPException(status_code=400, detail="Invalid test type")   # "assessment" is reserved for published exams
    body.exam_type = exam_type
    body.topic = _clean_text(body.topic, "Topic")
    body.subject = _clean_text(body.subject, "Subject")
    body.grade = _clean_text(body.grade, "Class", 20)
    body.chapter = _clean_text(body.chapter, "Chapter", 100)
    # SCHOOLS: the questions come from the STUDENT'S OWN school (its own Admin Console key). The school is read
    # from the student's profile, never from the request. load_school also gives the DB connection back.
    school = load_school(db, user["sub"])
    # IMPORTANT: fetch questions BEFORE touching the DB. If the Admin Console is asleep,
    # fetch_questions may wait up to ~2 min; no DB transaction may be open during that wait.
    try:
        raw_questions = fetch_questions(
            topic=body.topic, subject=body.subject, grade=body.grade,
            chapter=body.chapter, limit=num_questions, api_key=school["api_key"],
        )
    except Exception as e:
        raise admin_failure(e, school)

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

    attempt_id = str(uuid.uuid4())
    cur = db.cursor()
    try:
        ensure_snapshot_column(db, cur)

        # started_at comes from the DATABASE clock (NOW()), and /submit compares against the same
        # clock, so the time limit is exact whatever the server's / column's time zone is.
        cur.execute("""
            INSERT INTO public.exam_attempts
            (id, user_id, exam_type, topic, num_questions, duration_seconds, status, started_at, questions_snapshot)
            VALUES (%s, %s, %s, %s, %s, %s, 'in_progress', NOW(), %s::jsonb)
            RETURNING started_at
        """, (attempt_id, user["sub"], body.exam_type, selected, len(questions),
              duration_seconds, json.dumps(questions)))
        started_at = cur.fetchone()[0]
        db.commit()
    except psycopg2.errors.CheckViolation:
        db.rollback()
        raise HTTPException(status_code=400, detail="Invalid test type")
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()

    return {
        "attempt": {
            "id": attempt_id,
            "duration_seconds": duration_seconds,
            "num_questions": len(questions),
            "started_at": started_at.isoformat() if hasattr(started_at, "isoformat") else str(started_at)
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
# The score is worked out from the questions we SHOWN (the snapshot saved at /start), never
# from the list the client sends:
#   * every question counts once (a repeated question_id is ignored after the first answer),
#   * question ids that are not in the test are ignored,
#   * total = number of questions in the test, so skipping questions can not raise accuracy,
#   * the attempt row is locked (FOR UPDATE), so two parallel submits can not both give XP,
#   * NEW: a submit later than duration + LATE_GRACE_SECONDS is still scored and shown, but gives
#     NO XP / streak / skill change (before, anybody could start a test, look the answers up
#     for hours, and then submit for full XP).
@router.post("/submit")
def submit_exam(body: SubmitExamRequest, user=Depends(get_current_user), db=Depends(get_db)):
    try:
        uuid.UUID(body.attempt_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Attempt not found or already submitted")

    cur = db.cursor()
    try:
        ensure_snapshot_column(db, cur)

        # Verify attempt belongs to user, and pull the snapshot we saved at /start
        # (assessment_id IS NULL: a published exam is submitted through /quiz/exam/..., never here)
        cur.execute("""
            SELECT id, EXTRACT(EPOCH FROM (NOW() - started_at)), questions_snapshot, duration_seconds
            FROM public.exam_attempts
            WHERE id = %s AND user_id = %s AND status = 'in_progress' AND assessment_id IS NULL
            FOR UPDATE
        """, (body.attempt_id, user["sub"]))
        attempt = cur.fetchone()
        if not attempt:
            raise HTTPException(status_code=404, detail="Attempt not found or already submitted")

        elapsed_s = float(attempt[1] or 0)
        snapshot = attempt[2] or []
        allowed_s = int(attempt[3] or MAX_DURATION_SECONDS) + LATE_GRACE_SECONDS
        late = elapsed_s > allowed_s
        if not snapshot:
            raise HTTPException(status_code=400, detail="This attempt has no questions")

        # first answer per question wins
        first_answer = {}
        for a in body.answers:
            if a.question_id not in first_answer:
                first_answer[a.question_id] = a

        # Get user theta (clamped, so an old out-of-range value in the DB cannot keep growing)
        cur.execute("SELECT theta FROM public.user_skill_profile WHERE user_id = %s LIMIT 1", (user["sub"],))
        theta_row = cur.fetchone()
        theta = clamp_theta(float(theta_row[0])) if theta_row else 0.0

        score = 0
        total = len(snapshot)
        topic_stats = {}
        review = []
        total_time = 0

        for q in snapshot:
            ans = first_answer.get(q["id"])
            n_options = len(q.get("options") or [])
            selected = ans.selected_index if ans else None
            if selected is not None and not (0 <= selected < n_options):
                selected = None                       # an index that does not exist is "not answered"
            time_ms = max(0, min(ans.time_ms, MAX_TIME_MS)) if ans else 0

            correct_index = q["correct_index"]
            difficulty = q["difficulty"]
            is_correct = selected is not None and selected == correct_index
            if is_correct:
                score += 1

            # Admin Console's public API doesn't expose IRT parameters (a/b/c) yet -> neutral defaults.
            # A late submit does not change the skill estimate.
            if not late:
                theta = update_theta(theta, 1.0, 0.0, 0.25, is_correct)

            topic_key = q.get("topic") or "General"
            if topic_key not in topic_stats:
                topic_stats[topic_key] = {"correct": 0, "total": 0}
            topic_stats[topic_key]["total"] += 1
            if is_correct:
                topic_stats[topic_key]["correct"] += 1

            total_time += time_ms

            review.append({
                "question_id": q["id"],
                "question": q["question"],
                "options": q["options"],
                "correct_index": correct_index,
                "selected_index": selected,
                "is_correct": is_correct,
                "explanation": q.get("explanation"),
                "topic": topic_key,
                "difficulty": difficulty
            })

            cur.execute("""
                INSERT INTO public.responses
                (id, attempt_id, question_id, selected_index, is_correct, time_ms, difficulty, user_id)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            """, (str(uuid.uuid4()), body.attempt_id, q["id"], selected, is_correct, time_ms, difficulty, user["sub"]))

        accuracy = score / total if total > 0 else 0
        avg_time_ms = total_time // total if total > 0 else 0

        cur.execute("""
            UPDATE public.exam_attempts
            SET status = 'submitted', score = %s, total = %s, accuracy = %s,
                theta = %s, avg_time_ms = %s, submitted_at = NOW()
            WHERE id = %s
        """, (score, total, accuracy, theta, avg_time_ms, body.attempt_id))

        new_badges = []
        xp_earned = 0
        if not late:
            cur.execute("""
                INSERT INTO public.user_skill_profile (user_id, theta, attempts, accuracy)
                VALUES (%s, %s, 1, %s)
                ON CONFLICT (user_id) DO UPDATE
                SET theta = %s,
                    attempts = user_skill_profile.attempts + 1,
                    accuracy = (user_skill_profile.accuracy + %s) / 2
            """, (user["sub"], theta, accuracy, theta, accuracy))

            bonus = 20 if (accuracy >= 0.8 and total >= MIN_QUESTIONS_FOR_BONUS) else 0
            xp_earned = score * 10 + bonus

            # XP + streak + level + league + badges in one place (progress.py)
            award = award_xp(cur, user["sub"], xp_earned)
            new_badges = award.get("new_badges", [])   # [{code, name, description, icon}, ...]

        db.commit()

        cur.execute("SELECT xp, level, current_streak, league FROM public.user_stats WHERE user_id = %s", (user["sub"],))
        updated_stats = cur.fetchone()
    except Exception:
        db.rollback()          # also releases the FOR UPDATE lock when we raise a 404 / 400 above
        raise
    finally:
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
            "avg_time_ms": avg_time_ms,
            "late": late,                      # True = submitted after the time limit: scored, but no XP
        },
        "review": review,
        "topicBreakdown": topic_breakdown,
        "skill": {"theta": theta, "attempts": 1, "accuracy": accuracy},
        "gamification": {
            "xp_earned": xp_earned,
            "new_badges": new_badges,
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
# SCHOOLS: it is the catalog of the student's own school.
@router.get("/catalog")
def quiz_catalog(user=Depends(get_current_user), db=Depends(get_db)):
    school = load_school(db, user["sub"])
    try:
        return fetch_catalog(api_key=school["api_key"])
    except Exception as e:
        raise admin_failure(e, school)


# ─── History: list of this user's finished PRACTICE tests ─────────────────
# (published exams are listed by /quiz/exam/history, so assessment_id IS NULL here)
@router.get("/history")
def quiz_history(limit: int = 50, offset: int = 0, user=Depends(get_current_user), db=Depends(get_db)):
    limit = max(1, min(limit, 100))
    offset = max(0, offset)
    cur = db.cursor()
    try:
        cur.execute("""
            SELECT id, exam_type, topic, num_questions, score, total, accuracy, submitted_at
            FROM public.exam_attempts
            WHERE user_id = %s AND status = 'submitted' AND assessment_id IS NULL
            ORDER BY submitted_at DESC NULLS LAST
            LIMIT %s OFFSET %s
        """, (user["sub"], limit, offset))
        rows = cur.fetchall()
        cur.execute("""
            SELECT COUNT(*) FROM public.exam_attempts
            WHERE user_id = %s AND status = 'submitted' AND assessment_id IS NULL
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
# FIX: this used to work for an attempt that was still IN PROGRESS, so anybody could start a
# test, call this endpoint and read every correct answer. Now only a SUBMITTED attempt is shown.
# NEW: and never a published exam's attempt (assessment_id IS NULL): its answers are shown only
# by /quiz/exam/attempts/{id}/review, after the exam window is over.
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
            FROM public.exam_attempts WHERE id = %s AND user_id = %s AND assessment_id IS NULL
        """, (attempt_id, user["sub"]))
        a = cur.fetchone()
        if not a:
            raise HTTPException(status_code=404, detail="Attempt not found")
        if a[12] != "submitted":
            raise HTTPException(status_code=403, detail="Finish and submit this test to see the answers.")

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


# ─── Published exams (routers/exam.py): addresses /quiz/exam/... ──────────
# Included LAST, after every route of this file is defined.
from routers.exam import router as exam_router  # noqa: E402
router.include_router(exam_router)