from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel
from typing import List
from database import get_db
from routers.auth import verify_token
from admin_api_client import fetch_questions, normalize_question, is_usable
from progress import award_xp
from timeutil import today_ist
from school_service import load_school, load_public_school, public_school_id, admin_failure
import uuid
import json
import random

router = APIRouter(prefix="/gk", tags=["gk"])

DAILY_SET_SIZE = 10

# Daily GK = a mix from OUR OWN verified question bank in the Admin Console
# (no AI generation here any more). 2 questions from each subject below = 10.
GK_MIX = [("GK", 2), ("GEOGRAPHY", 2), ("HISTORY", 2), ("SCIENCE", 2), ("POLITY", 2)]

# NEW: CURRENT AFFAIRS. Up to CURRENT_AFFAIRS_COUNT of the 10 questions are current-affairs questions (approved by a
# person in the Admin Console, made from a news source, not older than CURRENT_AFFAIRS_MAX_AGE_DAYS and not past their
# valid_until date). The other questions come from GK_MIX as before. If there are no current-affairs questions (or the
# Admin Console is an older version without them) Daily GK is exactly what it was: 10 questions from GK_MIX.
# Set CURRENT_AFFAIRS_COUNT = 0 to switch this off.
CURRENT_AFFAIRS_COUNT = 2
CURRENT_AFFAIRS_MAX_AGE_DAYS = 30
CURRENT_AFFAIRS_CATEGORY = "Current Affairs"      # the label the student sees on those questions


def get_current_user(authorization: str = Header(...)):
    token = authorization.replace("Bearer ", "")
    return verify_token(token)


class GKAnswerItem(BaseModel):
    question_id: str
    selected_index: int


class GKSubmitRequest(BaseModel):
    set_id: str
    answers: List[GKAnswerItem]


# ─── NEW: which school's quiz does this student play? ─────
# A school is optional. A student WITH a school plays his school's set. A student WITHOUT a school plays the set
# of the PUBLIC school (see school_service.py: PUBLIC_SCHOOL_NAME), so he gets exactly the same questions.
# A school that is switched off (403) is NOT replaced by the public school.
def _school_for_student(db, user_id: str) -> dict:
    try:
        return load_school(db, user_id)
    except HTTPException as e:
        if e.status_code == 400 and "choose your school" in str(e.detail).lower():
            return load_public_school(db)     # 400 again (same text) if there is no public school
        raise


# ─── Helper: turn whatever the DB driver returned into a clean list of str ──
# psycopg2 returns uuid[] / text[] columns as a raw string like
# "{id1,id2,id3}" (not a Python list) unless the array type is registered.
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


def _fetch_today_set(cur, today, school_id):
    cur.execute("""
        SELECT id, set_date, question_ids, brief, categories
        FROM public.daily_gk_sets
        WHERE set_date = %s AND school_id = %s
        LIMIT 1
    """, (today, school_id))
    return cur.fetchone()


# ─── NEW: current affairs helpers ─────────────────────────────
def _collect_current_affairs(api_key, seed, seen):
    """Up to CURRENT_AFFAIRS_COUNT usable current-affairs questions that are not older than
    CURRENT_AFFAIRS_MAX_AGE_DAYS. NEVER raises: if anything goes wrong (Admin Console error, an older Admin Console
    that does not know current affairs) today's Daily GK simply has none and is filled from GK_MIX as before."""
    if CURRENT_AFFAIRS_COUNT <= 0:
        return []
    try:
        got = fetch_questions(kind="current_affairs", max_age_days=CURRENT_AFFAIRS_MAX_AGE_DAYS,
                              limit=CURRENT_AFFAIRS_COUNT * 3, seed=seed, api_key=api_key)
    except Exception as e:
        print(f"[gk] current affairs skipped: {e}")
        return []

    out = []
    for q in got:
        # an older Admin Console ignores the kind filter and sends no "kind": such a question is NOT current affairs
        if q.get("kind") != "current_affairs" or q["id"] in seen:
            continue
        if not is_usable(normalize_question(q)):
            continue
        out.append(q)
        seen.add(q["id"])
        if len(out) >= CURRENT_AFFAIRS_COUNT:
            break
    return out


def _with_source(explanation, norm):
    """The explanation of a current-affairs question ends with its source (only shown after the student has played)."""
    src = (norm.get("source_name") or "").strip()
    when = (norm.get("as_of") or "").strip()
    if not src and not when:
        return explanation
    line = "Source: " + (src or "news") + (f" (as of {when})" if when else "")
    return f"{explanation}\n\n{line}" if explanation else line


def _collect_questions_for_today(school):
    """
    Returns up to DAILY_SET_SIZE raw questions (each with options carrying
    is_correct and the explanation), taken from THIS SCHOOL's approved question bank
    (the school's own Admin Console key). The seed (today's date + the school) keeps the pick stable for the day.

    NEW: up to CURRENT_AFFAIRS_COUNT of them are current-affairs questions; the rest are the GK_MIX questions
    (picked one subject after the other, so a smaller number still spreads over the subjects).
    """
    api_key = school["api_key"]
    seed = f"{today_ist().isoformat()}:{school['id']}"
    picked, seen = [], set()
    try:
        # evergreen questions: kind="evergreen" keeps news questions out of this part (an older Admin Console ignores it)
        pools = []
        for subject, n in GK_MIX:
            got = fetch_questions(subject=subject, limit=n, seed=seed, api_key=api_key, kind="evergreen")
            pools.append([q for q in got if q.get("kind") != "current_affairs"])
        order = list(range(len(pools)))
        random.Random(seed).shuffle(order)               # which subject goes first changes from day to day
        while any(pools) and len(picked) < DAILY_SET_SIZE:
            for idx in order:
                if pools[idx] and len(picked) < DAILY_SET_SIZE:
                    q = pools[idx].pop(0)
                    if q["id"] not in seen:
                        picked.append(q)
                        seen.add(q["id"])

        if len(picked) < DAILY_SET_SIZE:
            for q in fetch_questions(limit=DAILY_SET_SIZE * 3, seed=seed, api_key=api_key, kind="evergreen"):
                if q.get("kind") != "current_affairs" and q["id"] not in seen and len(picked) < DAILY_SET_SIZE:
                    picked.append(q)
                    seen.add(q["id"])
    except Exception as e:
        raise admin_failure(e, school)

    # NEW: make room for today's current-affairs questions (the last evergreen picks give way)
    current = _collect_current_affairs(api_key, seed, seen)
    if current:
        picked = picked[:DAILY_SET_SIZE - len(current)] + current

    random.Random(seed).shuffle(picked)   # same order for everyone today
    return picked[:DAILY_SET_SIZE]


# ─── Get / Build Today's GK Set ───────────────────────────
# Today's set is built once (first visitor of the day) and cached in our own
# gk_questions / daily_gk_sets tables, so everybody sees the SAME set today and
# /gk/submit can score locally without calling the Admin Console.
#
# FIX: the slow call to the Admin Console (can take ~2 min when it is asleep) now happens
# BEFORE the lock is taken. Before, the first visitor held the lock during that wait and every
# other user was stuck behind it. The pick is seeded by today's date, so two people who both
# fetch get the same questions, and the re-check under the lock makes sure only one set is saved.
@router.get("/today")
def get_today_gk(user=Depends(get_current_user), db=Depends(get_db)):
    school = _school_for_student(db, user["sub"])   # the student's school, or the public school when he has none
    cur = db.cursor()
    today = today_ist()

    try:
        set_row = _fetch_today_set(cur, today, school["id"])
        raw_questions = None

        if not set_row:
            db.commit()                                   # end the read transaction before the slow part
            cur.close()
            db.release()          # give the connection back to the pool while we wait for the Admin Console
            raw_questions = _collect_questions_for_today(school)
            cur = db.cursor()     # takes a fresh connection from the pool

            # short lock: only the "check again + save" step
            cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"daily_gk_build:{school['id']}",))   # one lock per school
            set_row = _fetch_today_set(cur, today, school["id"])   # someone may have built it while we fetched

        if not set_row:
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
                explanation = norm["explanation"]
                if norm.get("kind") == "current_affairs":
                    # NEW: shown to the student as its own category, and the explanation ends with the source
                    subject_name = CURRENT_AFFAIRS_CATEGORY
                    explanation = _with_source(explanation, norm)
                if subject_name not in used_subjects:
                    used_subjects.append(subject_name)

                q_id = str(uuid.uuid4())
                cur.execute("""
                    INSERT INTO public.gk_questions (id, question, options, correct_index, explanation, category)
                    VALUES (%s, %s, %s::jsonb, %s, %s, %s)
                """, (q_id, norm["question"], json.dumps(norm["options"]),
                      norm["correct_index"], explanation, subject_name))
                new_question_ids.append(q_id)

            if not new_question_ids:
                db.rollback()
                return {"set": None, "questions": [], "previous_attempt": None}

            new_set_id = str(uuid.uuid4())
            qids_sql, qids_val = _list_param(cur, "daily_gk_sets", "question_ids", new_question_ids)
            cats_sql, cats_val = _list_param(cur, "daily_gk_sets", "categories", used_subjects)

            cur.execute(f"""
                INSERT INTO public.daily_gk_sets (id, set_date, question_ids, brief, categories, school_id)
                VALUES (%s, %s, {qids_sql}, %s, {cats_sql}, %s)
            """, (new_set_id, today, qids_val, None, cats_val, school["id"]))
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

    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()

    # Keep questions in the same order as the stored question_ids
    order = {qid: i for i, qid in enumerate(question_ids)}
    questions = sorted(questions, key=lambda r: order.get(str(r[0]), 999))

    # The correct answers + explanations are sent ONLY to a user who has already played this set.
    reveal = prev is not None

    def public_question(q):
        item = {"id": str(q[0]), "question": q[1], "options": q[2], "category": q[5]}
        if reveal:
            item["correct_index"] = q[3]
            item["explanation"] = q[4]
        return item

    return {
        "set": {
            "id": str(set_id),
            "set_date": str(set_date),
            "question_ids": question_ids,
            "brief": brief,
            "categories": categories,
        },
        "questions": [public_question(q) for q in questions],
        "previous_attempt": {
            "score": prev[0], "total": prev[1], "answers": prev[2],
        } if prev else None,
    }


# ─── Submit GK ────────────────────────────────────────────
# Scored against the questions OF THE SET (not against the list the client sends):
#   * only TODAY's set can be played,
#   * every question counts once (a repeated question_id is ignored after the first answer),
#   * question ids that are not in the set are ignored,
#   * total = number of questions in the set, so leaving questions out can not raise the score,
#   * FIX: two parallel submits are serialised with a per-(user, set) advisory lock and an
#     explicit "already played?" check. Before, this relied on ON CONFLICT (user_id, set_id),
#     which only works if the gk_attempts table has a UNIQUE constraint on exactly those columns
#     (if it does not, every submit fails with a 500). This version works either way.
# The correct answers are sent back here (in "review"), AFTER the answers are locked in.
@router.post("/submit")
def submit_gk(body: GKSubmitRequest, user=Depends(get_current_user), db=Depends(get_db)):
    try:
        uuid.UUID(body.set_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="Set not found")

    cur = db.cursor()
    try:
        cur.execute("SELECT set_date, question_ids, school_id FROM public.daily_gk_sets WHERE id = %s", (body.set_id,))
        set_row = cur.fetchone()
        if not set_row:
            raise HTTPException(status_code=404, detail="Set not found")
        # only the set of the student's OWN school can be played; a student WITHOUT a school plays the PUBLIC school's set
        cur.execute("SELECT school_id FROM public.profiles WHERE id = %s", (user["sub"],))
        mine = cur.fetchone()
        if not mine:
            raise HTTPException(status_code=404, detail="Set not found")
        my_school = mine[0] if mine[0] is not None else public_school_id(cur)
        if my_school is None or str(my_school) != str(set_row[2]):
            raise HTTPException(status_code=404, detail="Set not found")
        if set_row[0] != today_ist():
            raise HTTPException(status_code=400, detail="This quiz is closed. Play today's Daily GK.")

        # one submit at a time per (user, set); the lock is released at commit / rollback
        cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"gk_submit:{user['sub']}:{body.set_id}",))
        cur.execute("SELECT 1 FROM public.gk_attempts WHERE user_id = %s AND set_id = %s", (user["sub"], body.set_id))
        if cur.fetchone():
            raise HTTPException(status_code=400, detail="Already submitted today's GK")

        question_ids = _to_str_list(set_row[1])
        cur.execute("""
            SELECT id, correct_index, explanation, options FROM public.gk_questions
            WHERE id = ANY(%s::uuid[])
        """, (question_ids,))
        qmap = {str(r[0]): (r[1], r[2], r[3]) for r in cur.fetchall()}
        if not qmap:
            raise HTTPException(status_code=400, detail="This quiz has no questions")

        chosen = {}
        for a in body.answers:
            if a.question_id in qmap and a.question_id not in chosen:
                chosen[a.question_id] = a.selected_index

        score = 0
        answers_data = []
        review = []
        for qid in question_ids:
            if qid not in qmap:
                continue
            correct_index, explanation, options = qmap[qid]
            n_options = len(options) if isinstance(options, list) else 0
            selected = chosen.get(qid)
            if selected is not None and not (0 <= selected < n_options):
                selected = None
            is_correct = selected is not None and selected == correct_index
            if is_correct:
                score += 1
            if selected is not None:
                answers_data.append({"question_id": qid, "selected_index": selected, "is_correct": is_correct})
            review.append({
                "question_id": qid, "selected_index": selected, "is_correct": is_correct,
                "correct_index": correct_index, "explanation": explanation,
            })

        total = len(qmap)
        xp_earned = score * 5

        cur.execute("""
            INSERT INTO public.gk_attempts (id, user_id, set_id, score, total, answers)
            VALUES (%s, %s, %s, %s, %s, %s::jsonb)
        """, (str(uuid.uuid4()), user["sub"], body.set_id, score, total, json.dumps(answers_data)))

        # XP + streak + level + league + badges (progress.py / badges.py).
        # The attempt row is inserted ABOVE, so the GK count for the badges already includes it.
        stats = award_xp(cur, user["sub"], xp_earned)
        new_badges = stats.get("new_badges", [])   # [{code, name, description, icon}, ...]

        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()

    return {
        "score": score,
        "total": total,
        "xp_earned": xp_earned,
        "stats": stats,
        "new_badges": new_badges,
        "review": review,
    }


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