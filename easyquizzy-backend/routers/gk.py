from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel
from typing import List
from database import get_db
from routers.auth import verify_token
import uuid
import json

router = APIRouter(prefix="/gk", tags=["gk"])

def get_current_user(authorization: str = Header(...)):
    token = authorization.replace("Bearer ", "")
    return verify_token(token)

class GKAnswerItem(BaseModel):
    question_id: str
    selected_index: int

class GKSubmitRequest(BaseModel):
    set_id: str
    answers: List[GKAnswerItem]

# ─── Get Latest GK Set ────────────────────────────────────
@router.get("/today")
def get_today_gk(user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()

    cur.execute("""
        SELECT id, set_date, question_ids, brief, categories
        FROM public.daily_gk_sets
        ORDER BY set_date DESC LIMIT 1
    """)
    set_row = cur.fetchone()
    if not set_row:
        cur.close()
        return {"set": None, "questions": [], "previous_attempt": None}

    set_id, set_date, question_ids, brief, categories = set_row

    cur.execute("""
        SELECT id, question, options, correct_index, explanation, category
        FROM public.gk_questions WHERE id = ANY(%s)
    """, (question_ids,))
    questions = cur.fetchall()

    cur.execute("""
        SELECT score, total, answers FROM public.gk_attempts
        WHERE user_id = %s AND set_id = %s
    """, (user["sub"], set_id))
    prev = cur.fetchone()
    cur.close()

    return {
        "set": {
            "id": set_id,
            "set_date": str(set_date),
            "question_ids": question_ids,
            "brief": brief,
            "categories": categories or []
        },
        "questions": [
            {"id": q[0], "question": q[1], "options": q[2],
             "correct_index": q[3], "explanation": q[4], "category": q[5]}
            for q in questions
        ],
        "previous_attempt": {
            "score": prev[0], "total": prev[1], "answers": prev[2]
        } if prev else None
    }

# ─── Submit GK ────────────────────────────────────────────
@router.post("/submit")
def submit_gk(body: GKSubmitRequest, user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()

    cur.execute("""
        SELECT id FROM public.gk_attempts
        WHERE user_id = %s AND set_id = %s
    """, (user["sub"], body.set_id))
    if cur.fetchone():
        raise HTTPException(status_code=400, detail="Already submitted today's GK")

    question_ids = [a.question_id for a in body.answers]
    cur.execute("""
        SELECT id, correct_index FROM public.gk_questions WHERE id = ANY(%s::uuid[])
    """, (question_ids,))
    correct_map = {str(q[0]): q[1] for q in cur.fetchall()}

    score = 0
    answers_data = []
    for ans in body.answers:
        is_correct = ans.selected_index == correct_map.get(ans.question_id)
        if is_correct:
            score += 1
        answers_data.append({
            "question_id": ans.question_id,
            "selected_index": ans.selected_index,
            "is_correct": is_correct
        })

    total = len(body.answers)
    xp_earned = score * 5

    cur.execute("""
        INSERT INTO public.gk_attempts (id, user_id, set_id, score, total, answers)
        VALUES (%s, %s, %s, %s, %s, %s::jsonb)
    """, (str(uuid.uuid4()), user["sub"], body.set_id, score, total, json.dumps(answers_data)))

    cur.execute("""
        UPDATE public.user_stats SET xp = xp + %s, weekly_xp = weekly_xp + %s
        WHERE user_id = %s
    """, (xp_earned, xp_earned, user["sub"]))

    db.commit()
    cur.close()

    return {"score": score, "total": total, "xp_earned": xp_earned}