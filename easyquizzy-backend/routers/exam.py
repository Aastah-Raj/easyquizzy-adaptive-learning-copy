"""
routers/exam.py   (APP backend)  -  published EXAMS (not practice)

It is mounted by quiz.py, so the addresses are  /quiz/exam/...   (no change in main.py).

How an exam works
  * The student starts a published exam from the Admin Console. The SERVER decides everything:
      - the time:   duration_minutes of the exam (+ the extra-time % of its Session Config), counted from the DATABASE clock.
                    The phone only shows a countdown from "remaining_seconds"; nothing on the phone can change the deadline.
      - the paper:  the exam's questions, copied into the attempt (attempt.questions_snapshot) so that nothing changed later in
                    the Admin Console can disturb a student who is already writing. The correct answers stay on the server.
      - the order:  questions / options are shuffled per student (if the exam says so). The order is saved, so it stays the
                    same when the student comes back (app crash, phone restart).
  * Rules (from the exam and its Session Config, saved with the attempt):
      - the exam can be STARTED only while it is open (between opens_at and closes_at). A student who started in time keeps
        his full time even if the window closes meanwhile.
      - max_attempts per student (default 1; 0 = no limit), allow_resume (default yes).
      - ONE running attempt per student per exam (database rule), so a double tap or a second phone just gets the same attempt.
  * Answers are saved on the server as the student goes (PUT .../answers); an app crash loses nothing.
  * When the time is over the exam is scored by itself from what was saved (status "expired"). That happens when anything
    touches the attempt, and the database can do it for everybody every minute (see 04_app_exam_migration.sql).
  * Marks: see exam_finalize_attempt() in the migration (negative marking from the exam's rules; decimals allowed).
  * Marks are shown right after submit. The per-question review (correct answers) is shown only after the window is closed AND
    everybody's time is over (and only if the exam allows it), so the first student cannot pass the answers on.
  * Organiser tools (secret header): reset one student's attempt, score all expired attempts.

SCHOOLS (new): the exam list, the exam and its paper are fetched with the key of the STUDENT'S OWN school
(school_service.load_school), so a student only sees the exams of his school. A student who has already started
an exam can still resume it (that needs no Admin Console).

Settings (environment): EXAM_ADMIN_SECRET   needed for the organiser endpoints (they are switched off when it is empty).
"""

import hmac
import json
import logging
import os
import random
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import List, Optional

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel

from database import get_db
from routers.auth import verify_token
from admin_api_client import (
    fetch_assessment, fetch_assessment_paper, fetch_assessments, is_usable, normalize_question,
)
from progress import award_xp
from school_service import load_school

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/exam", tags=["exam"])

SUBMIT_GRACE_SECONDS = 30            # network allowance: answers / submit are still accepted this long after the deadline
UNTIMED_SECONDS = 12 * 3600          # an exam with no duration still ends after this long
MAX_TIME_MS = 10 * 60 * 1000         # one question never counts for more than 10 minutes
MAX_SAVE_BATCH = 100
XP_PER_CORRECT = 10                  # XP for a student who submitted IN TIME (set both to 0 for no XP)
XP_ACCURACY_BONUS = 20
MIN_QUESTIONS_FOR_BONUS = 5


def get_current_user(authorization: str = Header(...)):
    token = authorization.replace("Bearer ", "")
    return verify_token(token)


# ─── Models ───────────────────────────────────────────────
class StartRequest(BaseModel):
    assessment_id: str


class AnswerIn(BaseModel):
    question_id: str
    selected_index: Optional[int] = None      # null = clear the answer. Leave the field out = keep what is saved.
    marked_for_review: Optional[bool] = None
    time_ms: Optional[int] = None


class SaveAnswersRequest(BaseModel):
    answers: List[AnswerIn]


class SubmitRequest(BaseModel):
    answers: List[AnswerIn] = []              # a final sync of everything the phone has (optional)


class ResetRequest(BaseModel):
    assessment_id: str
    user_id: Optional[str] = None
    email: Optional[str] = None
    reason: Optional[str] = None


# ─── Small helpers ──────────────────────────────────────────
def _uuid(value, message="Not found") -> str:
    try:
        return str(uuid.UUID(str(value)))
    except ValueError:
        raise HTTPException(status_code=404, detail=message)


def _iso(dt) -> Optional[str]:
    return dt.isoformat() if hasattr(dt, "isoformat") else (str(dt) if dt is not None else None)


def _f(x) -> Optional[float]:
    return float(x) if x is not None else None


def _trend(values: list) -> str:
    """"improving"/"declining"/"stable" from the first and last available (non-null) points of a
    series read left-to-right (oldest -> newest). Needs at least 2 points; a flat run within +-7
    accuracy points counts as "stable" rather than noise being read as a trend."""
    points = [v for v in values if v is not None]
    if len(points) < 2:
        return "insufficient_data"
    diff = points[-1] - points[0]
    if diff > 0.07:
        return "improving"
    if diff < -0.07:
        return "declining"
    return "stable"


def _parse_dt(value) -> Optional[datetime]:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    try:
        d = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _fields_set(model) -> set:
    return set(getattr(model, "model_fields_set", None) or getattr(model, "__fields_set__", set()))


def _admin(fn, *args, **kwargs):
    """Calls the Admin Console and turns every failure into a clear message for the student."""
    try:
        return fn(*args, **kwargs)
    except httpx.HTTPStatusError as e:
        code = e.response.status_code
        try:
            detail = e.response.json().get("detail")
        except Exception:  # noqa: BLE001
            detail = None
        if code == 404:
            raise HTTPException(status_code=404, detail="Exam not found")
        if code == 409:
            raise HTTPException(status_code=409, detail=detail or "This exam is not available right now.")
        if code in (401, 403):               # the school's key is wrong / expired / lacks a scope: it will not fix itself
            logger.error("The Admin Console refused the key of this school (HTTP %s): %s", code, detail)
            raise HTTPException(status_code=502, detail="Exams are not set up correctly for your school. Please contact support.")
        logger.error("Admin Console refused the exam request (%s): %s", code, detail)   # e.g. the key lacks a scope
        raise HTTPException(status_code=503, detail="Exams are not available right now. Please try again later.")
    except Exception as e:  # noqa: BLE001
        logger.warning("Admin Console exam call failed: %r", e)
        raise HTTPException(status_code=503, detail="Exams service is waking up. Please try again in a minute.")


_ATT_COLS = """id, user_id, assessment_id, status, started_at, expires_at, duration_seconds, num_questions,
   questions_snapshot, assessment_snapshot, score, correct_count, total, marks, max_marks, accuracy, avg_time_ms,
   submitted_at, review_available_at, wrong_count, unattempted_count,
   now() AS db_now, GREATEST(0, EXTRACT(EPOCH FROM (expires_at - now()))) AS remaining"""


def _load(cur, where: str, params, lock: bool = False) -> Optional[dict]:
    cur.execute(f"SELECT {_ATT_COLS} FROM public.exam_attempts WHERE {where}" + (" FOR UPDATE" if lock else ""), params)
    row = cur.fetchone()
    if not row:
        return None
    return dict(zip([d[0] for d in cur.description], row))


def _expire_due(db, cur, where: str, params):
    """Scores (as 'expired') every in-progress attempt, matching `where`, whose time + grace is over."""
    cur.execute(
        "SELECT public.exam_finalize_attempt(id, 'expired') FROM public.exam_attempts "
        "WHERE status = 'in_progress' AND assessment_id IS NOT NULL "
        "AND now() > expires_at + make_interval(secs => %s) AND " + where,
        [SUBMIT_GRACE_SECONDS] + list(params),
    )
    cur.fetchall()
    db.commit()


def _own_attempt(db, attempt_id: str, user_id: str, lock: bool = False) -> dict:
    """The attempt of this student (404 for anybody else's), after scoring it if its time is over."""
    attempt_id = _uuid(attempt_id, "Attempt not found")
    cur = db.cursor()
    try:
        _expire_due(db, cur, "id = %s AND user_id = %s", [attempt_id, user_id])
        a = _load(cur, "id = %s AND user_id = %s AND assessment_id IS NOT NULL AND status <> 'voided'", [attempt_id, user_id], lock)
        if not a:
            raise HTTPException(status_code=404, detail="Attempt not found")
        return a
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()


def _marking(snap: dict) -> dict:
    mc = _f(snap.get("marking_correct")); mc = 1.0 if mc is None else mc
    mu = _f(snap.get("marking_unattempted")) or 0.0
    wr = -abs(_f(snap.get("marking_incorrect")) or 0.0) if snap.get("negative_marking") else 0.0
    return {"correct": mc, "incorrect": wr, "unattempted": mu}


def _attempt_info(a: dict) -> dict:
    snap = a["assessment_snapshot"] or {}
    return {
        "id": str(a["id"]), "assessment_id": str(a["assessment_id"]), "name": snap.get("name"),
        "status": a["status"],
        "started_at": _iso(a["started_at"]), "expires_at": _iso(a["expires_at"]), "server_time": _iso(a["db_now"]),
        "remaining_seconds": int(a["remaining"]) if a["status"] == "in_progress" else 0,
        "duration_seconds": a["duration_seconds"], "num_questions": a["num_questions"],
        "marking": _marking(snap),
        "allow_review": snap.get("allow_review", True),       # may the student go back to earlier questions
        "security_settings": snap.get("security_settings") or {},
    }


def _public_questions(a: dict) -> list:
    """What the phone gets: never the correct answer, never the explanation."""
    return [
        {"id": q["id"], "position": q.get("position"), "question": q["question"], "options": q["options"],
         "difficulty": q.get("difficulty"), "topic": q.get("topic"), "chapter": q.get("chapter")}
        for q in (a["questions_snapshot"] or [])
    ]


def _saved_answers(cur, attempt_id) -> dict:
    cur.execute(
        "SELECT question_id, selected_index, marked_for_review FROM public.responses WHERE attempt_id = %s",
        (str(attempt_id),),
    )
    return {str(r[0]): {"selected_index": r[1], "marked_for_review": bool(r[2])} for r in cur.fetchall()}


def _result(a: dict) -> dict:
    return {
        "status": a["status"], "timed_out": a["status"] == "expired",
        "marks": _f(a["marks"]), "max_marks": _f(a["max_marks"]),
        "correct": a["correct_count"], "wrong": a["wrong_count"], "unattempted": a["unattempted_count"],
        "total": a["total"], "accuracy": _f(a["accuracy"]), "avg_time_ms": a["avg_time_ms"],
        "submitted_at": _iso(a["submitted_at"]),
    }


_CLOSES_TTL = 300           # seconds: the exam's closing time, as the Admin Console says it, is reused this long
_CLOSES_MAX = 200
_closes_cache: dict = {}    # assessment_id -> {"at": monotonic time, "closes": datetime or None}


def _closing_time(db, a: dict, user_id: str, fetch: bool) -> Optional[datetime]:
    """
    The exam's closing time as it is NOW: the later of the one saved with the attempt and the Admin Console's current one
    (the organiser may set or extend it after a student started). The Admin Console's answer is cached for a few minutes,
    so a screen that is opened again and again does not call it every time.
    fetch=False (the result screen right after a submit) only uses what is cached and never calls the Admin Console.
    """
    snap = a["assessment_snapshot"] or {}
    closes = _parse_dt(snap.get("closes_at"))
    aid = str(a["assessment_id"])
    ent = _closes_cache.get(aid)
    if ent is not None and time.monotonic() - ent["at"] >= _CLOSES_TTL:
        ent = None
    if ent is None and fetch:
        # the school's key is read BEFORE the try, so "choose your school" / "school not active" is not turned into a 503
        school = load_school(db, user_id)
        try:
            live = _parse_dt(fetch_assessment(aid, api_key=school["api_key"]).get("closes_at"))
        except httpx.HTTPStatusError as e:
            code = e.response.status_code
            if code in (401, 403):
                logger.error("The Admin Console refused the key of school %r (HTTP %s)", school.get("name"), code)
                raise HTTPException(status_code=502, detail="Exams are not set up correctly for your school. Please contact support.")
            if code != 404:        # 404 = not published any more: the saved time is all we have
                raise HTTPException(status_code=503, detail="Please try again in a moment.")
            live = None
        except Exception:  # noqa: BLE001
            raise HTTPException(status_code=503, detail="Please try again in a moment.")
        ent = {"at": time.monotonic(), "closes": live}
        _closes_cache[aid] = ent
        while len(_closes_cache) > _CLOSES_MAX:
            _closes_cache.pop(min(_closes_cache, key=lambda k: _closes_cache[k]["at"]), None)
    live = ent["closes"] if ent else None
    if live is not None and (closes is None or live > closes):
        closes = live
    return closes


def _review_info(a: dict, closes: Optional[datetime]) -> dict:
    """
    THE decision about the review, used by the result screen AND by /review, so they always agree:
      * the organiser switched the review off            -> not enabled
      * the exam has NO closing time                     -> closed (somebody else can still start it, so the first
                                                            student could pass the answers on)
      * otherwise: open from  closing time + the exam's duration + grace  (everybody's time is over).
    """
    snap = a["assessment_snapshot"] or {}
    if not snap.get("show_correct_after", True):
        return {"enabled": False, "available": False, "available_at": None}
    if closes is None:
        return {"enabled": True, "available": False, "available_at": None}
    review_at = closes + timedelta(seconds=a["duration_seconds"] + SUBMIT_GRACE_SECONDS)
    return {"enabled": True, "available": a["db_now"] >= review_at, "available_at": _iso(review_at)}


def _start_payload(db, a: dict, resumed: bool) -> dict:
    cur = db.cursor()
    try:
        answers = _saved_answers(cur, a["id"])
    finally:
        cur.close()
    return {"resumed": resumed, "attempt": _attempt_info(a), "questions": _public_questions(a), "answers": answers}


def _attempts_used(cur, user_id: str, assessment_id: str, finished_only: bool = False) -> int:
    """How many attempts the student has used. finished_only=True leaves out a RUNNING attempt: when one exists the
    student simply resumes it (it is not a new attempt), so it must never make a new start look like 'no attempts left'."""
    statuses = "('submitted', 'expired')" if finished_only else "('in_progress', 'submitted', 'expired')"
    cur.execute(
        f"SELECT count(*) FROM public.exam_attempts WHERE user_id = %s AND assessment_id = %s AND status IN {statuses}",
        (user_id, assessment_id),
    )
    return cur.fetchone()[0]


def _rules_of(ad: dict) -> dict:
    session = ad.get("session") or {}
    max_attempts = session.get("max_attempts")
    return {
        "max_attempts": 1 if max_attempts is None else int(max_attempts),     # 0 = no limit
        "allow_resume": session.get("allow_resume", True) is not False,
        "extra_pct": int(session.get("accessibility_extra_time_pct") or 0),
        "security_settings": session.get("security_settings") or {},
        "session": session,
    }


def _build_snapshot(raw_questions: list, ad: dict, seed: str) -> list:
    """The student's own paper: ordered, shuffled if the exam says so, with the correct answer's NEW position."""
    rng = random.Random(seed)
    raw = sorted(raw_questions, key=lambda q: q.get("position") or 0)
    if ad.get("randomize_questions"):
        rng.shuffle(raw)
    out = []
    for pos, rq in enumerate(raw, start=1):
        nq = normalize_question(rq)
        if not is_usable(nq):
            raise ValueError("a question of this exam cannot be shown (it must have exactly one correct option)")
        options, correct = list(nq["options"]), nq["correct_index"]
        if ad.get("randomize_options") and rq.get("qtype") != "true_false":
            order = list(range(len(options)))
            rng.shuffle(order)                      # new position k shows old option order[k]
            options = [options[i] for i in order]
            correct = order.index(correct)
        out.append({
            "id": str(nq["id"]), "position": pos, "question": nq["question"], "options": options,
            "correct_index": correct, "difficulty": nq["difficulty"] or 3, "explanation": nq["explanation"],
            "topic": nq["topic"] or "General", "chapter": nq["chapter"],
        })
    return out


# ─── The exams a student can see on Home ─────────────────────
@router.get("/available")
def available_exams(user=Depends(get_current_user), db=Depends(get_db)):
    uid = user["sub"]
    school = load_school(db, uid)                       # only the exams of the student's own school
    exams = _admin(fetch_assessments, api_key=school["api_key"])
    ids = [e["id"] for e in exams]

    cur = db.cursor()
    try:
        if ids:
            _expire_due(db, cur, "user_id = %s", [uid])
            cur.execute(
                """SELECT assessment_id, id, status, marks, max_marks, submitted_at
                   FROM public.exam_attempts
                   WHERE user_id = %s AND assessment_id = ANY(%s::uuid[]) AND status IN ('in_progress', 'submitted', 'expired')
                   ORDER BY started_at DESC""",
                (uid, ids),
            )
            rows = cur.fetchall()
        else:
            rows = []
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()

    mine: dict = {}
    for aid, att_id, status, marks, max_marks, sub in rows:
        m = mine.setdefault(str(aid), {"used": 0, "in_progress_attempt_id": None, "last": None})
        m["used"] += 1
        if status == "in_progress" and m["in_progress_attempt_id"] is None:
            m["in_progress_attempt_id"] = str(att_id)
        if status != "in_progress" and m["last"] is None:
            m["last"] = {"attempt_id": str(att_id), "status": status, "marks": _f(marks), "max_marks": _f(max_marks), "submitted_at": _iso(sub)}

    out = []
    for e in exams:
        rules = _rules_of(e)
        m = mine.get(str(e["id"]), {"used": 0, "in_progress_attempt_id": None, "last": None})
        unlimited = rules["max_attempts"] == 0
        if m["in_progress_attempt_id"]:
            can, reason = (True, None) if rules["allow_resume"] else (False, "You already started this exam and it cannot be resumed.")
        elif e["state"] == "upcoming":
            can, reason = False, "This exam has not opened yet."
        elif e["state"] == "ended":
            can, reason = False, "This exam has ended."
        elif not unlimited and m["used"] >= rules["max_attempts"]:
            can, reason = False, "You have used all your attempts."
        else:
            can, reason = True, None
        minutes = e.get("duration_minutes")
        out.append({
            "id": e["id"], "name": e["name"], "description": e.get("description"),
            "question_count": e["question_count"], "duration_minutes": minutes,
            "duration_seconds": int(round(minutes * 60 * (1 + rules["extra_pct"] / 100))) if minutes else None,
            "marking": _marking(e), "negative_marking": e.get("negative_marking"),
            "opens_at": e.get("opens_at"), "closes_at": e.get("closes_at"), "state": e["state"], "server_time": e.get("server_time"),
            "max_attempts": rules["max_attempts"], "attempts_used": m["used"],
            "in_progress_attempt_id": m["in_progress_attempt_id"], "last_attempt": m["last"],
            "can_start": can, "reason": reason,
        })
    return out


# ─── Start (or resume) ────────────────────────────────────────
@router.post("/start")
def start_exam(body: StartRequest, user=Depends(get_current_user), db=Depends(get_db)):
    assessment_id = _uuid(body.assessment_id, "Exam not found")
    uid = user["sub"]

    # 1. A running attempt of this student? Resume it. This needs no Admin Console (it may be asleep).
    cur = db.cursor()
    try:
        _expire_due(db, cur, "user_id = %s AND assessment_id = %s", [uid, assessment_id])
        running = _load(cur, "user_id = %s AND assessment_id = %s AND status = 'in_progress'", [uid, assessment_id])
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()
    if running:
        if (running["assessment_snapshot"] or {}).get("allow_resume") is False:
            raise HTTPException(status_code=409, detail="You have already started this exam and it cannot be resumed. Please ask the organiser.")
        return _start_payload(db, running, resumed=True)

    # 2. The exam as it is right now (fetched BEFORE any database work: the Admin Console may need ~2 minutes to wake up).
    #    It is fetched with the key of the student's own school: an exam of another school is simply "not found".
    school = load_school(db, uid)
    ad = _admin(fetch_assessment, assessment_id, api_key=school["api_key"])
    if ad["state"] == "upcoming":
        raise HTTPException(status_code=409, detail="This exam has not opened yet.")
    if ad["state"] == "ended":
        raise HTTPException(status_code=409, detail="This exam has ended. New attempts can no longer be started.")
    if not ad.get("ready"):
        raise HTTPException(status_code=409, detail="This exam is not ready yet. Please try again later.")
    rules = _rules_of(ad)

    # 3. Any attempt left?
    cur = db.cursor()
    try:
        used = _attempts_used(cur, uid, assessment_id, finished_only=True)
    finally:
        cur.close()
    if rules["max_attempts"] and used >= rules["max_attempts"]:
        raise HTTPException(status_code=409, detail="You have already used all your attempts for this exam.")
    db.commit()
    db.release()        # give the connection back to the pool BEFORE the slow paper call below

    # 4. The paper (the Admin Console is asked once for everybody of the school who starts together)
    paper = _admin(fetch_assessment_paper, assessment_id, ad.get("paper_hash"), api_key=school["api_key"])
    raw = paper.get("questions") or []
    if len(raw) != ad["question_count"]:
        logger.error("exam %s: paper has %s questions, the exam says %s", assessment_id, len(raw), ad["question_count"])
        raise HTTPException(status_code=409, detail="This exam is not ready yet. Please try again later.")

    attempt_id = str(uuid.uuid4())
    try:
        snapshot = _build_snapshot(raw, ad, seed=attempt_id)
    except ValueError as e:
        logger.error("exam %s cannot be started: %s", assessment_id, e)
        raise HTTPException(status_code=409, detail="This exam has a question that cannot be shown. Please tell the organiser.")

    minutes = ad.get("duration_minutes")
    duration_seconds = int(round(minutes * 60 * (1 + rules["extra_pct"] / 100))) if minutes else UNTIMED_SECONDS
    closes_at = _parse_dt(ad.get("closes_at"))
    review_at = (closes_at + timedelta(seconds=duration_seconds + SUBMIT_GRACE_SECONDS)) if closes_at else None
    snap_rules = {
        "assessment_id": assessment_id, "name": ad["name"], "description": ad.get("description"),
        "marking_correct": _f(ad.get("marking_correct")), "marking_incorrect": _f(ad.get("marking_incorrect")),
        "marking_unattempted": _f(ad.get("marking_unattempted")), "negative_marking": bool(ad.get("negative_marking")),
        "randomize_questions": bool(ad.get("randomize_questions")), "randomize_options": bool(ad.get("randomize_options")),
        "allow_review": ad.get("allow_review", True), "show_correct_after": ad.get("show_correct_after", True),
        "duration_minutes": minutes, "extra_time_pct": rules["extra_pct"],
        "opens_at": ad.get("opens_at"), "closes_at": ad.get("closes_at"),
        "max_attempts": rules["max_attempts"], "allow_resume": rules["allow_resume"],
        "security_settings": rules["security_settings"], "paper_hash": ad.get("paper_hash"),
    }

    # 5. Save the attempt. One student + one exam at a time (advisory lock), so a double tap / two phones cannot both start.
    cur = db.cursor()
    try:
        cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (f"exam:{uid}:{assessment_id}",))
        again = _load(cur, "user_id = %s AND assessment_id = %s AND status = 'in_progress'", [uid, assessment_id])
        if again:
            db.commit()
            return _start_payload(db, again, resumed=True)
        if rules["max_attempts"] and _attempts_used(cur, uid, assessment_id, finished_only=True) >= rules["max_attempts"]:
            raise HTTPException(status_code=409, detail="You have already used all your attempts for this exam.")
        cur.execute(
            """INSERT INTO public.exam_attempts
               (id, user_id, exam_type, topic, num_questions, duration_seconds, status, started_at, expires_at,
                questions_snapshot, assessment_id, assessment_snapshot, review_available_at, seed)
               VALUES (%s, %s, 'assessment', %s, %s, %s, 'in_progress', now(), now() + make_interval(secs => %s),
                       %s::jsonb, %s, %s::jsonb, %s, %s)""",
            (attempt_id, uid, ad["name"], len(snapshot), duration_seconds, duration_seconds,
             json.dumps(snapshot), assessment_id, json.dumps(snap_rules), review_at, attempt_id),
        )
        db.commit()
        a = _load(cur, "id = %s", [attempt_id])
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()
    return _start_payload(db, a, resumed=False)


# ─── One attempt: resume screen / result ────────────────────
@router.get("/attempts/{attempt_id}")
def get_attempt(attempt_id: str, user=Depends(get_current_user), db=Depends(get_db)):
    a = _own_attempt(db, attempt_id, user["sub"])
    if a["status"] == "in_progress":
        return {**_start_payload(db, a, resumed=True), "status": "in_progress"}
    closes = _closing_time(db, a, user["sub"], fetch=False)      # cached value only: this screen never waits for the Admin Console
    return {"status": a["status"], "attempt": _attempt_info(a), "result": _result(a), "review": _review_info(a, closes)}


# ─── Save answers as the student goes ──────────────────────────
_UPSERT = """
INSERT INTO public.responses (id, attempt_id, user_id, question_id, selected_index, is_correct, time_ms, difficulty, marked_for_review)
VALUES (gen_random_uuid(), %(attempt)s, %(user)s, %(q)s, %(sel)s, false, COALESCE(%(t)s, 0), %(diff)s, COALESCE(%(mark)s, false))
ON CONFLICT (attempt_id, question_id) DO UPDATE SET
  selected_index    = CASE WHEN %(has_sel)s THEN EXCLUDED.selected_index ELSE public.responses.selected_index END,
  time_ms           = COALESCE(%(t)s, public.responses.time_ms),
  marked_for_review = COALESCE(%(mark)s, public.responses.marked_for_review),
  updated_at        = now()
"""


def _apply_answers(cur, a: dict, answers: List[AnswerIn]):
    if len(answers) > MAX_SAVE_BATCH:
        raise HTTPException(status_code=400, detail=f"At most {MAX_SAVE_BATCH} answers per request")
    snap = a["questions_snapshot"] or []
    n_options = {q["id"]: len(q["options"]) for q in snap}
    difficulty = {q["id"]: q.get("difficulty") or 3 for q in snap}
    for ans in answers:
        try:
            qid = str(uuid.UUID(str(ans.question_id)))
        except ValueError:
            raise HTTPException(status_code=400, detail="One of the question ids is not valid")
        if qid not in n_options:
            raise HTTPException(status_code=400, detail="A question that is not in this exam was sent")
        has_sel = "selected_index" in _fields_set(ans)
        if has_sel and ans.selected_index is not None and not (0 <= ans.selected_index < n_options[qid]):
            raise HTTPException(status_code=400, detail="That option does not exist")
        t = None if ans.time_ms is None else max(0, min(int(ans.time_ms), MAX_TIME_MS))
        cur.execute(_UPSERT, {
            "attempt": str(a["id"]), "user": str(a["user_id"]), "q": qid, "sel": ans.selected_index, "has_sel": has_sel,
            "t": t, "diff": difficulty[qid], "mark": ans.marked_for_review,
        })


@router.put("/attempts/{attempt_id}/answers")
def save_answers(attempt_id: str, body: SaveAnswersRequest, user=Depends(get_current_user), db=Depends(get_db)):
    a = _own_attempt(db, attempt_id, user["sub"])
    if a["status"] != "in_progress":
        raise HTTPException(status_code=409, detail="Time is over. This exam has been submitted.")
    cur = db.cursor()
    try:
        # an answer is accepted until the deadline + a short grace (slow network). Later ones are refused.
        cur.execute("SELECT now() <= expires_at + make_interval(secs => %s) FROM public.exam_attempts WHERE id = %s",
                    (SUBMIT_GRACE_SECONDS, str(a["id"])))
        if not cur.fetchone()[0]:
            db.rollback()
            raise HTTPException(status_code=409, detail="Time is over. This exam has been submitted.")
        _apply_answers(cur, a, body.answers)
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()
    return {"saved": len(body.answers), "server_time": _iso(a["db_now"]), "remaining_seconds": int(a["remaining"])}


# ─── Submit ──────────────────────────────────────────────────
@router.post("/attempts/{attempt_id}/submit")
def submit_exam(attempt_id: str, body: SubmitRequest, user=Depends(get_current_user), db=Depends(get_db)):
    uid = user["sub"]
    attempt_id = _uuid(attempt_id, "Attempt not found")
    cur = db.cursor()
    try:
        a = _load(cur, "id = %s AND user_id = %s AND assessment_id IS NOT NULL AND status <> 'voided'", [attempt_id, uid], lock=True)
        if not a:
            raise HTTPException(status_code=404, detail="Attempt not found")

        gamification = None
        if a["status"] == "in_progress":
            within = a["db_now"] <= a["expires_at"] + timedelta(seconds=SUBMIT_GRACE_SECONDS)
            if within and body.answers:
                _apply_answers(cur, a, body.answers)       # the phone's final copy of the answers
            status = "submitted" if within else "expired"  # too late: scored from what was saved in time, answers sent now are ignored
            cur.execute("SELECT public.exam_finalize_attempt(%s, %s)", (attempt_id, status))
            a = _load(cur, "id = %s", [attempt_id])

            if a["status"] == "submitted":
                total = a["total"] or 0
                accuracy = (a["correct_count"] / total) if total else 0
                xp = a["correct_count"] * XP_PER_CORRECT + (XP_ACCURACY_BONUS if accuracy >= 0.8 and total >= MIN_QUESTIONS_FOR_BONUS else 0)
                # XP only for the FIRST finished attempt of an exam (unlimited attempts must not become an XP farm)
                cur.execute("SELECT count(*) FROM public.exam_attempts WHERE user_id = %s AND assessment_id = %s "
                            "AND status IN ('submitted', 'expired') AND id <> %s", (uid, a["assessment_id"], attempt_id))
                if cur.fetchone()[0] > 0:
                    xp = 0
                award = award_xp(cur, uid, xp) if xp else {}
                cur.execute("SELECT xp, level, current_streak, league FROM public.user_stats WHERE user_id = %s", (uid,))
                st = cur.fetchone()
                gamification = {
                    "xp_earned": xp, "new_badges": (award or {}).get("new_badges", []),
                    "stats": {"xp": st[0] if st else 0, "level": st[1] if st else 1,
                              "current_streak": st[2] if st else 0, "league": st[3] if st else "bronze"},
                }
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()

    closes = _closing_time(db, a, uid, fetch=False)
    return {"status": a["status"], "attempt": _attempt_info(a), "result": _result(a), "review": _review_info(a, closes),
            "gamification": gamification}


# ─── Review: correct answers, only when it is safe ───────────────
@router.get("/attempts/{attempt_id}/review")
def exam_review(attempt_id: str, user=Depends(get_current_user), db=Depends(get_db)):
    a = _own_attempt(db, attempt_id, user["sub"])
    if a["status"] == "in_progress":
        raise HTTPException(status_code=403, detail="Submit the exam first.")
    snap = a["assessment_snapshot"] or {}
    if not snap.get("show_correct_after", True):
        raise HTTPException(status_code=403, detail="The organiser has switched off the answer review for this exam.")

    closes = _closing_time(db, a, user["sub"], fetch=True)       # cached for a few minutes; refreshed from the Admin Console
    info = _review_info(a, closes)
    if closes is None:
        raise HTTPException(status_code=403, detail="The answers for this exam are not available yet. "
                                                    "They will be shown after the organiser sets a closing time and it has passed.")
    if not info["available"]:
        review_at = _parse_dt(info["available_at"])
        raise HTTPException(
            status_code=403,
            detail="The answers will be shown after the exam window is over and everybody's time has ended "
                   f"(from {review_at.astimezone(timezone.utc).strftime('%d %b %Y, %H:%M')} UTC).",
        )

    cur = db.cursor()
    try:
        cur.execute(
            "SELECT question_id, selected_index, is_correct, time_ms, marked_for_review FROM public.responses WHERE attempt_id = %s",
            (str(a["id"]),),
        )
        answered = {str(r[0]): r for r in cur.fetchall()}
    finally:
        cur.close()
    review = []
    for q in a["questions_snapshot"] or []:
        r = answered.get(q["id"])
        review.append({
            "question_id": q["id"], "position": q.get("position"), "question": q["question"], "options": q["options"],
            "correct_index": q["correct_index"], "selected_index": r[1] if r else None,
            "is_correct": bool(r[2]) if r else False, "time_ms": r[3] if r else None, "marked_for_review": bool(r[4]) if r else False,
            "explanation": q.get("explanation"), "topic": q.get("topic"), "chapter": q.get("chapter"), "difficulty": q.get("difficulty"),
        })
    return {"attempt": _attempt_info(a), "result": _result(a), "review": review}


# ─── History of the student's exams ───────────────────────────
@router.get("/history")
def exam_history(limit: int = 50, offset: int = 0, user=Depends(get_current_user), db=Depends(get_db)):
    limit = max(1, min(limit, 100))
    offset = max(0, offset)
    uid = user["sub"]
    cur = db.cursor()
    try:
        _expire_due(db, cur, "user_id = %s", [uid])
        cur.execute(
            """SELECT id, assessment_id, assessment_snapshot ->> 'name', status, marks, max_marks, accuracy, submitted_at, review_available_at
               FROM public.exam_attempts
               WHERE user_id = %s AND assessment_id IS NOT NULL AND status IN ('submitted', 'expired')
               ORDER BY submitted_at DESC NULLS LAST LIMIT %s OFFSET %s""",
            (uid, limit, offset),
        )
        rows = cur.fetchall()
        cur.execute("SELECT count(*) FROM public.exam_attempts WHERE user_id = %s AND assessment_id IS NOT NULL AND status IN ('submitted', 'expired')", (uid,))
        total = cur.fetchone()[0]
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()
    return {
        "total": total,
        "attempts": [
            {"id": str(r[0]), "assessment_id": str(r[1]), "name": r[2], "status": r[3], "marks": _f(r[4]), "max_marks": _f(r[5]),
             "accuracy": _f(r[6]), "submitted_at": _iso(r[7]), "review_available_at": _iso(r[8])}
            for r in rows
        ],
    }


# ─── Trend report: the student's own performance across their last few exams, broken down by
# topic ("cluster") - e.g. "improving in Algebra, declining in Grammar" rather than one flat number ───
@router.get("/report")
def exam_report(limit: int = 5, user=Depends(get_current_user), db=Depends(get_db)):
    limit = max(1, min(limit, 20))
    uid = user["sub"]
    cur = db.cursor()
    try:
        _expire_due(db, cur, "user_id = %s", [uid])
        cur.execute(
            """SELECT id, assessment_snapshot ->> 'name', accuracy, marks, max_marks, submitted_at, questions_snapshot
               FROM public.exam_attempts
               WHERE user_id = %s AND assessment_id IS NOT NULL AND status IN ('submitted', 'expired')
               ORDER BY submitted_at DESC NULLS LAST LIMIT %s""",
            (uid, limit),
        )
        rows = cur.fetchall()
        rows.reverse()  # oldest first, so the trend reads left-to-right like a timeline

        by_attempt = {}
        if rows:
            attempt_ids = [str(r[0]) for r in rows]
            cur.execute(
                "SELECT attempt_id, question_id, is_correct FROM public.responses WHERE attempt_id = ANY(%s)",
                (attempt_ids,),
            )
            for attempt_id, question_id, is_correct in cur.fetchall():
                by_attempt.setdefault(str(attempt_id), {})[str(question_id)] = bool(is_correct)
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()

    if not rows:
        return {"exams": [], "clusters": [], "overall_trend": "insufficient_data"}

    exams = []
    per_exam_topic_accuracy = []
    all_topics = []
    for attempt_id, name, accuracy, marks, max_marks, submitted_at, snapshot in rows:
        exams.append({
            "id": str(attempt_id), "name": name, "accuracy": _f(accuracy),
            "marks": _f(marks), "max_marks": _f(max_marks), "submitted_at": _iso(submitted_at),
        })
        answered = by_attempt.get(str(attempt_id), {})
        tally = {}  # topic -> [correct, total]
        for q in (snapshot or []):
            topic = q.get("topic") or "General"
            bucket = tally.setdefault(topic, [0, 0])
            bucket[1] += 1
            if answered.get(str(q["id"])):
                bucket[0] += 1
        topic_accuracy = {topic: (c / t if t else None) for topic, (c, t) in tally.items()}
        per_exam_topic_accuracy.append(topic_accuracy)
        for topic in topic_accuracy:
            if topic not in all_topics:
                all_topics.append(topic)

    clusters = []
    for topic in all_topics:
        series = [exam_topics.get(topic) for exam_topics in per_exam_topic_accuracy]
        clusters.append({"topic": topic, "accuracy_by_exam": series, "trend": _trend(series)})
    overall_series = [e["accuracy"] for e in exams]
    return {"exams": exams, "clusters": clusters, "overall_trend": _trend(overall_series)}


# ─── Organiser tools (secret header) ───────────────────────────
def _check_admin_secret(x_admin_secret: Optional[str]):
    secret = os.getenv("EXAM_ADMIN_SECRET", "")
    if not secret:
        raise HTTPException(status_code=503, detail="Organiser tools are switched off (EXAM_ADMIN_SECRET is not set).")
    if not x_admin_secret or not hmac.compare_digest(x_admin_secret.encode(), secret.encode()):
        raise HTTPException(status_code=403, detail="Forbidden")


@router.post("/admin/reset")
def admin_reset(body: ResetRequest, x_admin_secret: Optional[str] = Header(None), db=Depends(get_db)):
    """Gives a student a fresh start on one exam (phone broke, wrong network ...). His attempts are marked 'voided'
    (kept for the record) and no longer count towards max_attempts."""
    _check_admin_secret(x_admin_secret)
    assessment_id = _uuid(body.assessment_id, "Exam not found")
    if not body.user_id and not body.email:
        raise HTTPException(status_code=400, detail="Send user_id or email")
    cur = db.cursor()
    try:
        if body.user_id:
            user_id = _uuid(body.user_id, "User not found")
        else:
            cur.execute("SELECT id FROM app_auth.users WHERE lower(email) = %s", (body.email.strip().lower(),))
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="No student with that email")
            user_id = str(row[0])
        cur.execute(
            """UPDATE public.exam_attempts SET status = 'voided', voided_at = now(), void_reason = %s, updated_at = now()
               WHERE user_id = %s AND assessment_id = %s AND status IN ('in_progress', 'submitted', 'expired')
               RETURNING id""",
            (body.reason, user_id, assessment_id),
        )
        voided = [str(r[0]) for r in cur.fetchall()]
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()
    return {"voided": voided, "user_id": user_id}


@router.post("/admin/finalize-expired")
def admin_finalize_expired(x_admin_secret: Optional[str] = Header(None), db=Depends(get_db)):
    """Scores every attempt whose time ran out (the same thing the database schedule does)."""
    _check_admin_secret(x_admin_secret)
    cur = db.cursor()
    try:
        cur.execute("SELECT public.exam_finalize_expired(%s)", (SUBMIT_GRACE_SECONDS,))
        n = cur.fetchone()[0]
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()
    return {"finalized": n}