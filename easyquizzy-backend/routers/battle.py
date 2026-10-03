from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel
from typing import Optional
from database import get_db
from routers.auth import verify_token
from admin_api_client import fetch_questions, normalize_question, is_usable
import uuid
import json
import logging

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/battle", tags=["battle"])

def get_current_user(authorization: str = Header(...)):
    token = authorization.replace("Bearer ", "")
    return verify_token(token)

class CreateRoomRequest(BaseModel):
    topic: str = "General"
    difficulty: int = 2
    num_questions: int = 10

class AnswerRequest(BaseModel):
    room_id: str
    question_idx: int
    selected_index: int
    time_ms: int = 0

# Same idea as quiz.py: save the exact question set (with correct answers)
# we gave both players, so scoring during the match never has to call the
# Admin Console again.
#
# ALTER TABLE takes a heavy table lock, so we only run it ONCE per server
# process (not on every request) and commit right away to release the lock.
_snapshot_column_ready = False

def ensure_snapshot_column(cur):
    global _snapshot_column_ready
    if _snapshot_column_ready:
        return
    cur.execute("ALTER TABLE public.match_rooms ADD COLUMN IF NOT EXISTS questions_snapshot JSONB")
    cur.connection.commit()
    _snapshot_column_ready = True

# ─── Helper: join a room that is already waiting ──────────
# Returns the response dict if we joined a room, otherwise None.
def _try_join_waiting(cur, db, body: CreateRoomRequest, user):
    cur.execute("""
        SELECT id FROM public.match_rooms
        WHERE status = 'waiting' AND topic = %s AND difficulty = %s
        AND host_id != %s
        LIMIT 1
    """, (body.topic, body.difficulty, user["sub"]))
    waiting = cur.fetchone()
    if not waiting:
        return None

    room_id = waiting[0]

    cur.execute("SELECT question_ids FROM public.match_rooms WHERE id = %s", (room_id,))
    q_row = cur.fetchone()
    question_ids = q_row[0] if q_row else []

    # "AND status = 'waiting'" so two people can't both grab the same room
    cur.execute("""
        UPDATE public.match_rooms
        SET opponent_id = %s, status = 'active'
        WHERE id = %s AND status = 'waiting'
    """, (user["sub"], room_id))
    if cur.rowcount == 0:
        db.rollback()
        return None
    db.commit()

    return {"room_id": room_id, "role": "opponent", "question_ids": question_ids}

# ─── Create or Join Room ──────────────────────────────────
@router.post("/join")
def join_or_create(body: CreateRoomRequest, user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    try:
        ensure_snapshot_column(cur)

        # Find waiting room with same settings
        joined = _try_join_waiting(cur, db, body, user)
        if joined:
            return joined

        # End the open DB transaction BEFORE the slow call below. If the Admin
        # Console is asleep, fetch_questions may wait up to ~2 min, and we must
        # not hold DB locks during that time.
        db.rollback()

        # New room — questions now come from the Admin Console's public API,
        # not our local question_bank table.
        try:
            # "General" / "All" means any subject. (The Admin Console now matches subject
            # names exactly, so "General" would otherwise match nothing.)
            topic_filter = None if (body.topic or "").strip().lower() in ("", "general", "all") else body.topic
            raw_questions = fetch_questions(topic=topic_filter, difficulty=body.difficulty, limit=body.num_questions)
        except Exception as e:
            logger.warning("Admin service fetch failed: %r", e)
            raise HTTPException(
                status_code=503,
                detail="Questions service is waking up. Please try again in a minute."
            )

        if not raw_questions:
            raise HTTPException(status_code=404, detail="No questions available for this topic/difficulty yet.")

        # While we were waiting, another player may have opened a room with
        # the same settings — join them instead of creating a second room.
        joined = _try_join_waiting(cur, db, body, user)
        if joined:
            return joined

        questions = [normalize_question(q) for q in raw_questions]
        questions = [q for q in questions if is_usable(q)]
        if not questions:
            raise HTTPException(status_code=404, detail="No usable questions available for this topic/difficulty yet.")
        question_ids = [q["id"] for q in questions]

        room_id = str(uuid.uuid4())
        cur.execute("""
            INSERT INTO public.match_rooms
            (id, host_id, status, topic, difficulty, num_questions, question_ids,
             host_score, opponent_score, host_answers, opponent_answers, current_idx, questions_snapshot)
            VALUES (%s, %s, 'waiting', %s, %s, %s, %s::uuid[], 0, 0, '[]'::jsonb, '[]'::jsonb, 0, %s::jsonb)
        """, (room_id, user["sub"], body.topic, body.difficulty, len(questions), question_ids, json.dumps(questions)))
        db.commit()

        return {"room_id": room_id, "role": "host", "question_ids": question_ids}
    finally:
        cur.close()

# ─── Get Room ─────────────────────────────────────────────
@router.get("/{room_id}")
def get_room(room_id: str, user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    ensure_snapshot_column(cur)
    cur.execute("SELECT * FROM public.match_rooms WHERE id = %s", (room_id,))
    row = cur.fetchone()
    if not row:
        cur.close()
        raise HTTPException(status_code=404, detail="Room not found")

    # NOTE (unchanged from the original code): this relies on SELECT *
    # returning columns in exactly this order. Since we just added
    # questions_snapshot with ALTER TABLE, it lands as the LAST column —
    # confirm this matches your actual table before relying on it further.
    cols = ["id", "status", "topic", "difficulty", "question_ids", "num_questions",
            "host_id", "opponent_id", "host_score", "opponent_score",
            "host_answers", "opponent_answers", "current_idx", "winner_id",
            "created_at", "started_at", "finished_at", "updated_at", "questions_snapshot"]
    result = dict(zip(cols, row))

    snapshot = result.get("questions_snapshot") or []
    questions_by_id = {q["id"]: q for q in snapshot}

    question_ids = result.get("question_ids") or []
    if isinstance(question_ids, str):
        question_ids = question_ids.strip("{}").split(",") if question_ids.strip("{}") else []

    current_idx = result.get("current_idx") or 0

    if result["status"] == "active" and current_idx < len(question_ids):
        q_id = question_ids[current_idx]
        q = questions_by_id.get(q_id)
        result["question"] = {"id": q_id, "question": q["question"], "options": q["options"]} if q else None
    else:
        result["question"] = None

    cur.close()
    return result

# ─── Submit Answer ────────────────────────────────────────
@router.post("/answer")
def submit_answer(body: AnswerRequest, user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    ensure_snapshot_column(cur)
    cur.execute("""
        SELECT host_id, opponent_id, question_ids, host_answers, opponent_answers,
               current_idx, host_score, opponent_score, num_questions, questions_snapshot
        FROM public.match_rooms WHERE id = %s AND status = 'active'
    """, (body.room_id,))
    room = cur.fetchone()
    if not room:
        cur.close()
        raise HTTPException(status_code=404, detail="Room not found")

    (host_id, opp_id, question_ids, host_ans, opp_ans, cur_idx,
     host_score, opp_score, num_q, snapshot) = room

    is_host = user["sub"] == host_id

    if isinstance(question_ids, str):
        question_ids = question_ids.strip("{}").split(",") if question_ids.strip("{}") else []

    questions_by_id = {q["id"]: q for q in (snapshot or [])}
    q_id = question_ids[body.question_idx]
    q = questions_by_id.get(q_id)
    is_correct = bool(q) and body.selected_index == q["correct_index"]

    new_ans = {"idx": body.question_idx, "selected": body.selected_index,
               "correct": bool(is_correct), "time_ms": body.time_ms}

    if is_host:
        host_ans = (host_ans or []) + [new_ans]
        if is_correct:
            host_score += 1
        cur.execute("""
            UPDATE public.match_rooms SET host_answers = %s::jsonb, host_score = %s WHERE id = %s
        """, (json.dumps(host_ans), host_score, body.room_id))
    else:
        opp_ans = (opp_ans or []) + [new_ans]
        if is_correct:
            opp_score += 1
        cur.execute("""
            UPDATE public.match_rooms SET opponent_answers = %s::jsonb, opponent_score = %s WHERE id = %s
        """, (json.dumps(opp_ans), opp_score, body.room_id))

    host_ans_now = host_ans if is_host else (host_ans or [])
    opp_ans_now = opp_ans if not is_host else (opp_ans or [])
    host_done = any(a.get("idx") == cur_idx for a in host_ans_now)
    opp_done = any(a.get("idx") == cur_idx for a in opp_ans_now)

    if host_done and opp_done:
        next_idx = cur_idx + 1
        if next_idx >= num_q:
            winner_id = host_id if host_score > opp_score else (opp_id if opp_score > host_score else None)
            cur.execute("""
                UPDATE public.match_rooms SET status = 'finished', winner_id = %s WHERE id = %s
            """, (winner_id, body.room_id))
        else:
            cur.execute("""
                UPDATE public.match_rooms SET current_idx = %s WHERE id = %s
            """, (next_idx, body.room_id))

    db.commit()
    cur.close()
    return {"success": True, "is_correct": is_correct}