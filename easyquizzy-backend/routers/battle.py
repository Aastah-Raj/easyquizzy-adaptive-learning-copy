from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel
from typing import Optional
from database import get_db
from routers.auth import verify_token
import uuid
import json
from datetime import datetime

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

# ─── Create or Join Room ──────────────────────────────────
@router.post("/join")
def join_or_create(body: CreateRoomRequest, user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()

    # Find waiting room with same settings
    cur.execute("""
        SELECT id FROM public.match_rooms
        WHERE status = 'waiting' AND topic = %s AND difficulty = %s
        AND host_id != %s
        LIMIT 1
    """, (body.topic, body.difficulty, user["sub"]))
    waiting = cur.fetchone()

    if waiting:
        room_id = waiting[0]

        # Get questions for the room
        cur.execute("""
            SELECT question_ids FROM public.match_rooms WHERE id = %s
        """, (room_id,))
        q_row = cur.fetchone()
        question_ids = q_row[0] if q_row else []

        # Join existing room
        cur.execute("""
            UPDATE public.match_rooms
            SET opponent_id = %s, status = 'active'
            WHERE id = %s
        """, (user["sub"], room_id))
        db.commit()
        cur.close()

        return {"room_id": room_id, "role": "opponent", "question_ids": question_ids}

    # Create new room - get questions
    cur.execute("""
        SELECT id FROM public.question_bank
        WHERE approved = true AND difficulty = %s
        ORDER BY RANDOM() LIMIT %s
    """, (body.difficulty, body.num_questions))
    questions = cur.fetchall()
    question_ids = [q[0] for q in questions]

    room_id = str(uuid.uuid4())
    cur.execute("""
        INSERT INTO public.match_rooms
        (id, host_id, status, topic, difficulty, num_questions, question_ids,
         host_score, opponent_score, host_answers, opponent_answers, current_idx)
        VALUES (%s, %s, 'waiting', %s, %s, %s, %s::uuid[], 0, 0, '[]'::jsonb, '[]'::jsonb, 0)
    """, (room_id, user["sub"], body.topic, body.difficulty, body.num_questions, question_ids))
    db.commit()
    cur.close()

    return {"room_id": room_id, "role": "host", "question_ids": question_ids}

# ─── Get Room ─────────────────────────────────────────────
@router.get("/{room_id}")
def get_room(room_id: str, user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("SELECT * FROM public.match_rooms WHERE id = %s", (room_id,))
    row = cur.fetchone()
    if not row:
        cur.close()
        raise HTTPException(status_code=404, detail="Room not found")

    cols = ["id", "status", "topic", "difficulty", "question_ids", "num_questions",
            "host_id", "opponent_id", "host_score", "opponent_score",
            "host_answers", "opponent_answers", "current_idx", "winner_id",
            "created_at", "started_at", "finished_at", "updated_at"]
    result = dict(zip(cols, row))

    # Current question ka data attach karo (frontend ko alag se fetch nahi karna)
    question_ids = result.get("question_ids") or []

    # psycopg2 kabhi uuid[] ko string format mein return karta hai, list mein convert karo
    if isinstance(question_ids, str):
        question_ids = question_ids.strip("{}").split(",") if question_ids.strip("{}") else []

    current_idx = result.get("current_idx") or 0

    if result["status"] == "active" and current_idx < len(question_ids):
        q_id = question_ids[current_idx]
        cur.execute("""
            SELECT id, question, options FROM public.question_bank WHERE id = %s
        """, (q_id,))
        q_row = cur.fetchone()
        if q_row:
            result["question"] = {"id": q_row[0], "question": q_row[1], "options": q_row[2]}
        else:
            result["question"] = None
    else:
        result["question"] = None

    cur.close()
    return result

# ─── Submit Answer ────────────────────────────────────────
@router.post("/answer")
def submit_answer(body: AnswerRequest, user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("""
        SELECT host_id, opponent_id, question_ids, host_answers, opponent_answers,
               current_idx, host_score, opponent_score, num_questions
        FROM public.match_rooms WHERE id = %s AND status = 'active'
    """, (body.room_id,))
    room = cur.fetchone()
    if not room:
        raise HTTPException(status_code=404, detail="Room not found")

    host_id, opp_id, question_ids, host_ans, opp_ans, cur_idx, host_score, opp_score, num_q = room
    is_host = user["sub"] == host_id

    # psycopg2 kabhi uuid[] ko string format mein return karta hai, list mein convert karo
    if isinstance(question_ids, str):
        question_ids = question_ids.strip("{}").split(",") if question_ids.strip("{}") else []

    # Check correct answer
    q_id = question_ids[body.question_idx]
    cur.execute("SELECT correct_index FROM public.question_bank WHERE id = %s", (q_id,))
    correct = cur.fetchone()
    is_correct = correct and body.selected_index == correct[0]

    # Update answers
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

    # Check if both answered current question
    host_ans_now = host_ans if is_host else (host_ans or [])
    opp_ans_now = opp_ans if not is_host else (opp_ans or [])
    host_done = any(a.get("idx") == cur_idx for a in host_ans_now)
    opp_done = any(a.get("idx") == cur_idx for a in opp_ans_now)

    if host_done and opp_done:
        next_idx = cur_idx + 1
        if next_idx >= num_q:
            # Game over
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