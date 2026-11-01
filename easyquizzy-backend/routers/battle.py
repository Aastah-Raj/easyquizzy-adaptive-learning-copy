from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel
from database import get_db
from routers.auth import verify_token
from admin_api_client import fetch_questions, normalize_question, is_usable
from school_service import load_school, admin_failure
import uuid
import json
import logging

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/battle", tags=["battle"])

MAX_TIME_MS = 10 * 60 * 1000      # one answer never counts for more than 10 minutes
ROOM_WAIT_INTERVAL = "2 minutes"  # a waiting room older than this is abandoned

def get_current_user(authorization: str = Header(...)):
    token = authorization.replace("Bearer ", "")
    return verify_token(token)

class CreateRoomRequest(BaseModel):
    topic: str = "General"
    difficulty: int = 0          # 0 = "any level"
    num_questions: int = 5

class AnswerRequest(BaseModel):
    room_id: str
    question_idx: int
    selected_index: int
    time_ms: int = 0

class CancelRequest(BaseModel):
    room_id: str

def _room_uuid(value: str) -> str:
    """A bad room id is a clean 404, not a database error."""
    try:
        return str(uuid.UUID(str(value)))
    except (ValueError, AttributeError, TypeError):
        raise HTTPException(status_code=404, detail="Room not found")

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
    # migrations.py creates the column at startup. A plain look-up takes no table lock (an ALTER does, even when nothing changes).
    cur.execute("SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' "
                "AND table_name = 'match_rooms' AND column_name = 'questions_snapshot'")
    if cur.fetchone():
        _snapshot_column_ready = True
        return
    cur.execute("ALTER TABLE public.match_rooms ADD COLUMN IF NOT EXISTS questions_snapshot JSONB")
    cur.connection.commit()
    _snapshot_column_ready = True

def _parse_ids(question_ids):
    # uuid[] can come back from the driver as a '{a,b,c}' string or as a list.
    if isinstance(question_ids, str):
        inner = question_ids.strip("{}")
        return inner.split(",") if inner else []
    return [str(q) for q in (question_ids or [])]

# ─── Helper: join a room that is already waiting ──────────
# Only rooms younger than 2 minutes are joinable (older ones are abandoned).
# Returns the response dict if we joined a room, otherwise None.
def _try_join_waiting(cur, db, body: CreateRoomRequest, user, school_id):
    # only rooms of the player's OWN school can be joined
    cur.execute(f"""
        SELECT id FROM public.match_rooms
        WHERE status = 'waiting' AND topic = %s AND difficulty = %s
        AND host_id != %s AND school_id = %s
        AND created_at > now() - interval '{ROOM_WAIT_INTERVAL}'
        ORDER BY created_at ASC
        LIMIT 1
    """, (body.topic, body.difficulty, user["sub"], school_id))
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
    # sane values (a huge topic text / difficulty must not reach the database or the Admin Console)
    body.topic = (body.topic or "General").strip()[:60] or "General"
    body.difficulty = max(0, min(body.difficulty, 5))
    body.num_questions = max(1, min(body.num_questions, 20))

    school = load_school(db, user["sub"])      # the player's own school (400 if none chosen yet)
    cur = db.cursor()
    try:
        ensure_snapshot_column(cur)

        # Clean up this player's own abandoned rooms. Before, every tap on "Find match" made a new
        # waiting room (and a call to the Admin Console) and old ones were never removed.
        cur.execute(f"""
            DELETE FROM public.match_rooms
            WHERE host_id = %s AND status = 'waiting'
              AND NOT (topic = %s AND difficulty = %s AND created_at > now() - interval '{ROOM_WAIT_INTERVAL}')
        """, (user["sub"], body.topic, body.difficulty))
        # Already waiting with the same settings? Return that room instead of making another.
        cur.execute(f"""
            SELECT id, question_ids FROM public.match_rooms
            WHERE host_id = %s AND status = 'waiting' AND topic = %s AND difficulty = %s
              AND created_at > now() - interval '{ROOM_WAIT_INTERVAL}'
            LIMIT 1
        """, (user["sub"], body.topic, body.difficulty))
        mine = cur.fetchone()
        db.commit()
        if mine:
            return {"room_id": str(mine[0]), "role": "host", "question_ids": _parse_ids(mine[1])}

        # Find waiting room with same settings (same school)
        joined = _try_join_waiting(cur, db, body, user, school["id"])
        if joined:
            return joined

        # End the open DB transaction BEFORE the slow call below. If the Admin
        # Console is asleep, fetch_questions may wait up to ~2 min, and we must
        # not hold DB locks during that time.
        db.rollback()
        cur.close()
        db.release()              # also give the connection back to the pool while we wait

        # New room: questions come from the Admin Console's public API.
        try:
            # "General" / "All" means any subject.
            subject_filter = None if body.topic.lower() in ("", "general", "all") else body.topic
            # difficulty 0 = any level -> no difficulty filter
            difficulty_filter = body.difficulty if body.difficulty > 0 else None
            raw_questions = fetch_questions(subject=subject_filter, difficulty=difficulty_filter, limit=body.num_questions,
                                            api_key=school["api_key"])
        except Exception as e:
            raise admin_failure(e, school)

        if not raw_questions:
            raise HTTPException(status_code=404, detail="No questions available for this topic/difficulty yet.")

        # While we were waiting, another player may have opened a room with
        # the same settings: join them instead of creating a second room.
        cur = db.cursor()         # a fresh connection from the pool
        joined = _try_join_waiting(cur, db, body, user, school["id"])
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
             host_score, opponent_score, host_answers, opponent_answers, current_idx,
             questions_snapshot, created_at, school_id)
            VALUES (%s, %s, 'waiting', %s, %s, %s, %s::uuid[], 0, 0, '[]'::jsonb, '[]'::jsonb, 0, %s::jsonb, now(), %s)
        """, (room_id, user["sub"], body.topic, body.difficulty, len(questions), question_ids, json.dumps(questions),
              school["id"]))
        db.commit()

        return {"room_id": room_id, "role": "host", "question_ids": question_ids}
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()

# ─── Cancel (host leaves while waiting) ───────────────────
@router.post("/cancel")
def cancel_room(body: CancelRequest, user=Depends(get_current_user), db=Depends(get_db)):
    room_id = _room_uuid(body.room_id)
    cur = db.cursor()
    try:
        # Only the host, and only while nobody has joined yet.
        cur.execute("""
            DELETE FROM public.match_rooms
            WHERE id = %s AND host_id = %s AND status = 'waiting'
        """, (room_id, user["sub"]))
        cancelled = cur.rowcount > 0
        db.commit()
        return {"success": True, "cancelled": cancelled}
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()

# ─── Get Room ─────────────────────────────────────────────
# FIX 1: only the two players of a room can read it (before, any logged-in user who knew a room
#        id could read both players' ids, scores and answers). A stranger gets 404.
# FIX 2: while the match is ACTIVE you do not see the other player's result for the question you
#        are on. Before, "opponent_score" went up and "opponent_answers" showed which option they
#        picked + whether it was right, as soon as they answered - so you could just wait, look,
#        and copy the right answer. Now the other player's answers / score only include questions
#        BOTH of you have already answered (idx < current_idx). When the match is finished, you
#        see everything. "other_answered_current" tells the screen whether to show
#        "opponent has answered".
@router.get("/{room_id}")
def get_room(room_id: str, user=Depends(get_current_user), db=Depends(get_db)):
    room_id = _room_uuid(room_id)
    cur = db.cursor()
    try:
        ensure_snapshot_column(cur)
        cur.execute("SELECT * FROM public.match_rooms WHERE id = %s", (room_id,))
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Room not found")

        # Column names come from the cursor itself, so this no longer depends
        # on the physical column order of the table.
        cols = [d[0] for d in cur.description]
        result = dict(zip(cols, row))

        uid = str(user["sub"])
        is_host = uid == str(result.get("host_id"))
        is_opp = result.get("opponent_id") is not None and uid == str(result.get("opponent_id"))
        if not is_host and not is_opp:
            raise HTTPException(status_code=404, detail="Room not found")

        # The snapshot holds the correct answers: use it here, never send it out.
        snapshot = result.pop("questions_snapshot", None) or []
        questions_by_id = {q["id"]: q for q in snapshot}

        question_ids = _parse_ids(result.get("question_ids"))
        current_idx = result.get("current_idx") or 0

        if result["status"] == "active" and current_idx < len(question_ids):
            q_id = question_ids[current_idx]
            q = questions_by_id.get(q_id)
            result["question"] = {"id": q_id, "question": q["question"], "options": q["options"]} if q else None
        else:
            result["question"] = None

        if result["status"] == "active":
            other_key = "opponent_answers" if is_host else "host_answers"
            other_score_key = "opponent_score" if is_host else "host_score"
            other = result.get(other_key) or []
            finished_q = [a for a in other if isinstance(a.get("idx"), int) and a["idx"] < current_idx]
            result["other_answered_current"] = any(a.get("idx") == current_idx for a in other)
            result[other_key] = finished_q
            result[other_score_key] = sum(1 for a in finished_q if a.get("correct"))

        return result
    finally:
        cur.close()

# ─── Submit Answer ────────────────────────────────────────
@router.post("/answer")
def submit_answer(body: AnswerRequest, user=Depends(get_current_user), db=Depends(get_db)):
    room_id = _room_uuid(body.room_id)
    time_ms = max(0, min(body.time_ms, MAX_TIME_MS))

    cur = db.cursor()
    try:
        ensure_snapshot_column(cur)

        # FOR UPDATE: if both players answer at the same moment, the second
        # request waits here until the first one is committed, so the
        # "both answered -> next question" check always sees both answers.
        cur.execute("""
            SELECT host_id, opponent_id, question_ids, host_answers, opponent_answers,
                   current_idx, host_score, opponent_score, num_questions, questions_snapshot
            FROM public.match_rooms WHERE id = %s AND status = 'active'
            FOR UPDATE
        """, (room_id,))
        room = cur.fetchone()
        if not room:
            raise HTTPException(status_code=404, detail="Room not found or match is not active")

        (host_id, opp_id, question_ids, host_ans, opp_ans, cur_idx,
         host_score, opp_score, num_q, snapshot) = room

        uid = str(user["sub"])
        is_host = uid == str(host_id)
        is_opp = opp_id is not None and uid == str(opp_id)
        if not is_host and not is_opp:
            raise HTTPException(status_code=403, detail="You are not a player in this match")

        question_ids = _parse_ids(question_ids)
        if body.question_idx != cur_idx or not (0 <= cur_idx < len(question_ids)):
            raise HTTPException(status_code=409, detail="That question has already moved on")

        host_ans = host_ans or []
        opp_ans = opp_ans or []
        my_ans = host_ans if is_host else opp_ans

        # Second answer to the same question: ignore it, do not count twice.
        for a in my_ans:
            if a.get("idx") == body.question_idx:
                db.rollback()
                return {"success": True, "duplicate": True, "is_correct": bool(a.get("correct"))}

        questions_by_id = {q["id"]: q for q in (snapshot or [])}
        q_id = question_ids[body.question_idx]
        q = questions_by_id.get(q_id)
        n_options = len(q.get("options") or []) if q else 0
        # an index that does not exist is simply a wrong answer
        is_correct = bool(q) and 0 <= body.selected_index < n_options and body.selected_index == q["correct_index"]

        new_ans = {"idx": body.question_idx, "selected": body.selected_index,
                   "correct": bool(is_correct), "time_ms": time_ms}

        if is_host:
            host_ans = host_ans + [new_ans]
            if is_correct:
                host_score += 1
            cur.execute("""
                UPDATE public.match_rooms SET host_answers = %s::jsonb, host_score = %s WHERE id = %s
            """, (json.dumps(host_ans), host_score, room_id))
        else:
            opp_ans = opp_ans + [new_ans]
            if is_correct:
                opp_score += 1
            cur.execute("""
                UPDATE public.match_rooms SET opponent_answers = %s::jsonb, opponent_score = %s WHERE id = %s
            """, (json.dumps(opp_ans), opp_score, room_id))

        host_done = any(a.get("idx") == cur_idx for a in host_ans)
        opp_done = any(a.get("idx") == cur_idx for a in opp_ans)

        if host_done and opp_done:
            next_idx = cur_idx + 1
            if next_idx >= num_q:
                winner_id = host_id if host_score > opp_score else (opp_id if opp_score > host_score else None)
                cur.execute("""
                    UPDATE public.match_rooms SET status = 'finished', winner_id = %s WHERE id = %s
                """, (winner_id, room_id))
            else:
                cur.execute("""
                    UPDATE public.match_rooms SET current_idx = %s WHERE id = %s
                """, (next_idx, room_id))

        db.commit()
        return {"success": True, "is_correct": is_correct}
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()