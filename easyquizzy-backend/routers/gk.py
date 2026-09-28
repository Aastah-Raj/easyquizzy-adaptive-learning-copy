from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel
from typing import List
from database import get_db
from routers.auth import verify_token
from admin_api_client import (
    fetch_questions,
    fetch_question_detail,
    generate_gk_questions,
    normalize_question,
)
import uuid
import json
from datetime import date

router = APIRouter(prefix="/gk", tags=["gk"])

DAILY_SET_SIZE = 10


def get_current_user(authorization: str = Header(...)):
    token = authorization.replace("Bearer ", "")
    return verify_token(token)


class GKAnswerItem(BaseModel):
    question_id: str
    selected_index: int


class GKSubmitRequest(BaseModel):
    set_id: str
    answers: List[GKAnswerItem]


# ─── Helper: turn whatever the DB driver returned into a clean list of str ──
# psycopg2 returns uuid[] / text[] columns as a raw string like
# "{id1,id2,id3}" (not a Python list) unless the array type is registered.
# Iterating that string would give single characters, so we parse it.
def _to_str_list(value) -> list:
    if value is None:
        return []
    if isinstance(value, (list, tuple)):
        return [str(x) for x in value]
    if isinstance(value, str):
        s = value.strip()
        if s.startswith("["):  # JSON array stored as text/jsonb
            try:
                return [str(x) for x in json.loads(s)]
            except Exception:
                pass
        s = s.strip("{}")
        return [p.strip().strip('"') for p in s.split(",") if p.strip()]
    return [str(value)]


# ─── Helper: adapt a Python list to whatever column type the table has ──
# We don't hard-code whether daily_gk_sets.question_ids / categories are
# uuid[], text[] or jsonb — we read the real column type and cast to match.
def _list_param(cur, table: str, column: str, values: list):
    cur.execute("""
        SELECT udt_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = %s AND column_name = %s
    """, (table, column))
    row = cur.fetchone()
    udt = row[0] if row else "_text"

    if udt in ("jsonb", "json"):
        return "%s::" + udt, json.dumps(values)
    if udt == "_uuid":
        return "%s::uuid[]", [str(v) for v in values]
    if udt == "_varchar":
        return "%s::varchar[]", [str(v) for v in values]
    return "%s::text[]", [str(v) for v in values]


def _fetch_today_set(cur, today):
    cur.execute("""
        SELECT id, set_date, question_ids, brief, categories
        FROM public.daily_gk_sets
        WHERE set_date = %s
        LIMIT 1
    """, (today,))
    return cur.fetchone()


def _collect_questions_for_today():
    """
    Returns up to DAILY_SET_SIZE raw questions (each with options carrying
    is_correct):
      1) ask the Admin Console to generate FRESH questions for today
      2) if we're still short, top up from the existing approved GK pool
    """
    raw_questions = []

    try:
        gen = generate_gk_questions(count=DAILY_SET_SIZE)
        for qid in gen.get("question_ids", []):
            try:
                raw_questions.append(fetch_question_detail(qid))
            except Exception as e:
                print(f"[gk] could not load generated question {qid}: {e}")
    except Exception as e:
        print(f"[gk] fresh generation failed, falling back to pool: {e}")

    if len(raw_questions) < DAILY_SET_SIZE:
        try:
            pool = fetch_questions(topic="GK", limit=DAILY_SET_SIZE)
        except Exception as e:
            if not raw_questions:
                raise HTTPException(
                    status_code=502,
                    detail=f"Could not fetch GK questions from admin service: {e}",
                )
            pool = []
        seen = {q["id"] for q in raw_questions}
        for q in pool:
            if q["id"] not in seen and len(raw_questions) < DAILY_SET_SIZE:
                raw_questions.append(q)
                seen.add(q["id"])

    return raw_questions


# ─── Get / Build Today's GK Set ───────────────────────────
# Today's set is built once (first visitor of the day) and cached in our
# own gk_questions / daily_gk_sets tables so:
#   1. Everyone sees the SAME set of questions today
#   2. /gk/submit can score locally without calling the Admin Console
@router.get("/today")
def get_today_gk(user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    today = date.today()

    try:
        set_row = _fetch_today_set(cur, today)

        if not set_row:
            # Serialize the "first visitor builds today's set" step, so two
            # people opening the page at the same moment don't trigger two
            # rounds of AI generation. Lock is released on commit/rollback.
            cur.execute("SELECT pg_advisory_xact_lock(hashtext('daily_gk_build'))")
            set_row = _fetch_today_set(cur, today)  # someone may have built it while we waited

        if not set_row:
            raw_questions = _collect_questions_for_today()

            if not raw_questions:
                db.rollback()
                return {"set": None, "questions": [], "previous_attempt": None}

            new_question_ids = []
            for q in raw_questions:
                norm = normalize_question(q)

                # Pool questions come from the LIST call, which has no
                # explanation — pick it up from the detail call.
                if not norm.get("explanation"):
                    try:
                        detail = fetch_question_detail(q["id"])
                        norm["explanation"] = detail.get("explanation")
                    except Exception as e:
                        print(f"[gk] no explanation for {q['id']}: {e}")

                # Skip anything unusable (no correct answer or too few options)
                if norm["correct_index"] is None or len(norm["options"]) < 2:
                    print(f"[gk] SKIPPED id={q.get('id')} qtype={q.get('qtype')} "
                          f"correct_index={norm['correct_index']}")
                    continue

                q_id = str(uuid.uuid4())
                cur.execute("""
                    INSERT INTO public.gk_questions (id, question, options, correct_index, explanation, category)
                    VALUES (%s, %s, %s::jsonb, %s, %s, %s)
                """, (q_id, norm["question"], json.dumps(norm["options"]),
                      norm["correct_index"], norm["explanation"], "GK"))
                new_question_ids.append(q_id)

            if not new_question_ids:
                db.rollback()
                return {"set": None, "questions": [], "previous_attempt": None}

            new_set_id = str(uuid.uuid4())
            qids_sql, qids_val = _list_param(cur, "daily_gk_sets", "question_ids", new_question_ids)
            cats_sql, cats_val = _list_param(cur, "daily_gk_sets", "categories", ["GK"])

            cur.execute(f"""
                INSERT INTO public.daily_gk_sets (id, set_date, question_ids, brief, categories)
                VALUES (%s, %s, {qids_sql}, %s, {cats_sql})
            """, (new_set_id, today, qids_val, None, cats_val))
            db.commit()

            set_row = (new_set_id, today, new_question_ids, None, ["GK"])

        set_id, set_date, question_ids_raw, brief, categories_raw = set_row

        # Normalize: DB may hand these back as "{a,b,c}" strings
        question_ids = _to_str_list(question_ids_raw)
        categories = _to_str_list(categories_raw)

        cur.execute("""
            SELECT id, question, options, correct_index, explanation, category
            FROM public.gk_questions WHERE id = ANY(%s::uuid[])
        """, (question_ids,))
        questions = cur.fetchall()

        cur.execute("""
            SELECT score, total, answers FROM public.gk_attempts
            WHERE user_id = %s AND set_id = %s
        """, (user["sub"], set_id))
        prev = cur.fetchone()

    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()

    # Keep questions in the same order as the stored question_ids
    order = {qid: i for i, qid in enumerate(question_ids)}
    questions = sorted(questions, key=lambda r: order.get(str(r[0]), 999))

    return {
        "set": {
            "id": str(set_id),
            "set_date": str(set_date),
            "question_ids": question_ids,
            "brief": brief,
            "categories": categories,
        },
        "questions": [
            {
                "id": str(q[0]), "question": q[1], "options": q[2],
                "correct_index": q[3], "explanation": q[4], "category": q[5],
            }
            for q in questions
        ],
        "previous_attempt": {
            "score": prev[0], "total": prev[1], "answers": prev[2],
        } if prev else None,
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
        cur.close()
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
            "is_correct": is_correct,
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