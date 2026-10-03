from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel
from typing import List
from database import get_db
from routers.auth import verify_token
from admin_api_client import fetch_questions, normalize_question, is_usable
from progress import award_xp
import uuid
import json
import random
from datetime import date

router = APIRouter(prefix="/gk", tags=["gk"])

DAILY_SET_SIZE = 10

# Daily GK = a mix from OUR OWN verified question bank in the Admin Console
# (no AI generation here any more). 2 questions from each subject below = 10.
GK_MIX = [("GK", 2), ("GEOGRAPHY", 2), ("HISTORY", 2), ("SCIENCE", 2), ("POLITY", 2)]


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
    is_correct and the explanation), taken from the approved question bank:
    GK_MIX gives a spread of subjects, and the seed (today's date) keeps the
    pick stable for the day. If a subject has too few questions, the rest is
    topped up from any subject. No duplicates inside the set.
    """
    seed = date.today().isoformat()
    picked, seen = [], set()
    try:
        for subject, n in GK_MIX:
            for q in fetch_questions(subject=subject, limit=n, seed=seed):
                if q["id"] not in seen:
                    picked.append(q)
                    seen.add(q["id"])

        if len(picked) < DAILY_SET_SIZE:
            for q in fetch_questions(limit=DAILY_SET_SIZE * 3, seed=seed):
                if q["id"] not in seen and len(picked) < DAILY_SET_SIZE:
                    picked.append(q)
                    seen.add(q["id"])
    except Exception as e:
        print(f"[gk] admin service not reachable: {e}")
        raise HTTPException(
            status_code=503,
            detail="Questions service is waking up. Please try again in a minute.",
        )

    random.Random(seed).shuffle(picked)   # same order for everyone today
    return picked[:DAILY_SET_SIZE]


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
            used_subjects = []
            for q in raw_questions:
                norm = normalize_question(q)

                # Skip anything unusable (no / several correct answers, too few options)
                if not is_usable(norm):
                    print(f"[gk] SKIPPED id={q.get('id')} qtype={q.get('qtype')} "
                          f"correct_index={norm['correct_index']}")
                    continue

                subject_name = norm.get("subject") or "GK"
                if subject_name not in used_subjects:
                    used_subjects.append(subject_name)

                q_id = str(uuid.uuid4())
                cur.execute("""
                    INSERT INTO public.gk_questions (id, question, options, correct_index, explanation, category)
                    VALUES (%s, %s, %s::jsonb, %s, %s, %s)
                """, (q_id, norm["question"], json.dumps(norm["options"]),
                      norm["correct_index"], norm["explanation"], subject_name))
                new_question_ids.append(q_id)

            if not new_question_ids:
                db.rollback()
                return {"set": None, "questions": [], "previous_attempt": None}

            new_set_id = str(uuid.uuid4())
            qids_sql, qids_val = _list_param(cur, "daily_gk_sets", "question_ids", new_question_ids)
            cats_sql, cats_val = _list_param(cur, "daily_gk_sets", "categories", used_subjects)

            cur.execute(f"""
                INSERT INTO public.daily_gk_sets (id, set_date, question_ids, brief, categories)
                VALUES (%s, %s, {qids_sql}, %s, {cats_sql})
            """, (new_set_id, today, qids_val, None, cats_val))
            db.commit()

            set_row = (new_set_id, today, new_question_ids, None, used_subjects)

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

    # XP + streak + level + league in one place (progress.py)
    stats = award_xp(cur, user["sub"], xp_earned)

    db.commit()
    cur.close()

    return {"score": score, "total": total, "xp_earned": xp_earned, "stats": stats}


# ─── History: list of this user's past Daily GK sets ──────────────────────
@router.get("/history")
def gk_history(limit: int = 30, user=Depends(get_current_user), db=Depends(get_db)):
    limit = max(1, min(limit, 100))
    cur = db.cursor()
    try:
        cur.execute("""
            SELECT a.set_id, d.set_date, a.score, a.total, a.completed_at
            FROM public.gk_attempts a
            LEFT JOIN public.daily_gk_sets d ON d.id = a.set_id
            WHERE a.user_id = %s
            ORDER BY a.completed_at DESC NULLS LAST
            LIMIT %s
        """, (user["sub"], limit))
        rows = cur.fetchall()
    finally:
        cur.close()

    return [
        {
            "set_id": str(r[0]),
            "set_date": str(r[1]) if r[1] else None,
            "score": r[2], "total": r[3],
            "completed_at": r[4].isoformat() if r[4] else None,
        }
        for r in rows
    ]


# ─── History: one past Daily GK set with the user's answers ───────────────
@router.get("/set/{set_id}")
def gk_set_review(set_id: str, user=Depends(get_current_user), db=Depends(get_db)):
    try:
        uuid.UUID(set_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Set not found")

    cur = db.cursor()
    try:
        cur.execute("""
            SELECT score, total, answers, completed_at FROM public.gk_attempts
            WHERE user_id = %s AND set_id = %s
        """, (user["sub"], set_id))
        attempt = cur.fetchone()
        if not attempt:
            raise HTTPException(status_code=404, detail="You have not played this set")

        cur.execute("SELECT set_date, question_ids FROM public.daily_gk_sets WHERE id = %s", (set_id,))
        set_row = cur.fetchone()
        question_ids = _to_str_list(set_row[1]) if set_row else []

        cur.execute("""
            SELECT id, question, options, correct_index, explanation, category
            FROM public.gk_questions WHERE id = ANY(%s::uuid[])
        """, (question_ids,))
        qrows = {str(r[0]): r for r in cur.fetchall()}
    finally:
        cur.close()

    answers = {a["question_id"]: a for a in (attempt[2] or [])}
    review = []
    for qid in question_ids:
        r = qrows.get(qid)
        if not r:
            continue
        a = answers.get(qid)
        review.append({
            "question_id": qid, "question": r[1], "options": r[2],
            "correct_index": r[3], "explanation": r[4], "category": r[5],
            "selected_index": a["selected_index"] if a else None,
            "is_correct": bool(a["is_correct"]) if a else False,
        })

    return {
        "set_id": set_id,
        "set_date": str(set_row[0]) if set_row else None,
        "score": attempt[0], "total": attempt[1],
        "completed_at": attempt[3].isoformat() if attempt[3] else None,
        "review": review,
    }