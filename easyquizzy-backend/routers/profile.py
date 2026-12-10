from fastapi import APIRouter, HTTPException, Depends, Header
from pydantic import BaseModel
from typing import List, Optional
import psycopg2
from database import get_db
from routers.auth import verify_token, school_code_user_limiter, _FailureLimiter, norm_email
from badges import safe_check_and_award_badges
from school_service import school_from_code
from otp_service import issue_otp, verify_otp
import phone_otp
import logging

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/profile", tags=["profile"])

UI_MODES = ("standard", "gamified")
MAX_NAME_CHARS = 60
MAX_EXAMS = 12
MAX_EXAM_CHARS = 60

# NEW: changing the email. A code is mailed to the NEW address; both steps are counted per student.
email_send_limiter = _FailureLimiter(max_fails=10, window_seconds=60 * 60)      # codes asked for, per student per hour
email_verify_limiter = _FailureLimiter(max_fails=10, window_seconds=15 * 60)    # wrong codes, per student

def get_current_user(authorization: str = Header(...)):
    token = authorization.replace("Bearer ", "")
    return verify_token(token)

class OnboardRequest(BaseModel):
    target_exams: List[str]
    ui_mode: str = "standard"
    school_code: Optional[str] = None    # SCHOOLS: the school's join code; used once, ignored if the student already has a school

class SchoolRequest(BaseModel):
    school_code: str

class UpdateProfileRequest(BaseModel):
    display_name: Optional[str] = None
    ui_mode: Optional[str] = None

class PhoneRequest(BaseModel):
    phone: str

class EmailCodeRequest(BaseModel):
    email: str

class EmailConfirmRequest(BaseModel):
    email: str
    otp: str

# CHANGED: what a client sends is checked now. Before, a name could be megabytes long (and is shown to
# everybody on the leaderboard), and ui_mode / target_exams could be any text.
def _check_ui_mode(value: str) -> str:
    if value not in UI_MODES:
        raise HTTPException(status_code=400, detail=f"ui_mode must be one of: {', '.join(UI_MODES)}")
    return value

def _check_name(value: str) -> str:
    name = " ".join((value or "").split())
    if not name or len(name) > MAX_NAME_CHARS:
        raise HTTPException(status_code=400, detail=f"Name must be 1 to {MAX_NAME_CHARS} characters")
    return name

def _check_exams(values: List[str]) -> List[str]:
    cleaned = []
    for v in values:
        v = " ".join((v or "").split())
        if not v or len(v) > MAX_EXAM_CHARS:
            raise HTTPException(status_code=400, detail=f"Each exam name must be 1 to {MAX_EXAM_CHARS} characters")
        if v not in cleaned:
            cleaned.append(v)
    if len(cleaned) > MAX_EXAMS:
        raise HTTPException(status_code=400, detail=f"Pick at most {MAX_EXAMS} exams")
    return cleaned

def _school_from_code_for_user(cur, code, user_id):
    """The ACTIVE school {"id", "name"} for a join code. Too many wrong codes from one student are blocked for a while."""
    key = f"code-user:{user_id}"
    school_code_user_limiter.check(key)
    try:
        return school_from_code(cur, code)
    except HTTPException:
        school_code_user_limiter.fail(key)
        raise

def _school_id_from_code(cur, code, user_id):
    return _school_from_code_for_user(cur, code, user_id)["id"]

# ─── Get Profile ──────────────────────────────────────────
@router.get("/")
def get_profile(user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("""
        SELECT display_name, ui_mode, target_exams, onboarded, avatar_url, school_id, phone, phone_verified
        FROM public.profiles WHERE id = %s
    """, (user["sub"],))
    row = cur.fetchone()
    cur.close()
    if not row:
        raise HTTPException(status_code=404, detail="Profile not found")
    return {
        "display_name": row[0],
        "ui_mode": row[1],
        "target_exams": row[2] or [],
        "onboarded": row[3],
        "avatar_url": row[4],
        "school_id": str(row[5]) if row[5] else None,
        "phone": row[6],
        "phone_verified": bool(row[7]),
    }

# ─── Onboard ──────────────────────────────────────────────
# (The app does not show an onboarding step any more; the route stays so an old app version still works.)
@router.patch("/onboard")
def onboard(body: OnboardRequest, user=Depends(get_current_user), db=Depends(get_db)):
    ui_mode = _check_ui_mode(body.ui_mode)
    exams = _check_exams(body.target_exams)
    cur = db.cursor()
    school_id = None
    if body.school_code:
        # the code is only checked (and wrong ones only counted) for a student who has NO school yet
        cur.execute("SELECT school_id FROM public.profiles WHERE id = %s", (user["sub"],))
        row = cur.fetchone()
        if row and row[0] is None:
            school_id = _school_id_from_code(cur, body.school_code, user["sub"])
    cur.execute("""
        UPDATE public.profiles
        SET target_exams = %s, ui_mode = %s, onboarded = true
        WHERE id = %s
    """, (exams, ui_mode, user["sub"]))
    if school_id:
        # onboarding only ever FILLS an empty school; changing a school is done with PATCH /profile/school
        cur.execute("UPDATE public.profiles SET school_id = %s WHERE id = %s AND school_id IS NULL", (school_id, user["sub"]))
    cur.execute("SELECT school_id FROM public.profiles WHERE id = %s", (user["sub"],))
    saved = cur.fetchone()
    db.commit()
    cur.close()
    return {"success": True, "ui_mode": ui_mode, "target_exams": exams,
            "school_id": str(saved[0]) if saved and saved[0] else None}

# ─── Update Profile ───────────────────────────────────────
@router.patch("/")
def update_profile(body: UpdateProfileRequest, user=Depends(get_current_user), db=Depends(get_db)):
    name = _check_name(body.display_name) if body.display_name is not None else None
    ui_mode = _check_ui_mode(body.ui_mode) if body.ui_mode is not None else None
    cur = db.cursor()
    if name is not None:
        cur.execute("UPDATE public.profiles SET display_name = %s WHERE id = %s", (name, user["sub"]))
    if ui_mode is not None:
        cur.execute("UPDATE public.profiles SET ui_mode = %s WHERE id = %s", (ui_mode, user["sub"]))
    db.commit()
    cur.close()
    return {"success": True}

# ─── Choose or CHANGE the school ──────────────────────────
# A school is optional. A student adds it (or moves to another school) by typing the JOIN CODE his school gave him
# (check it first with POST /auth/check-school-code). The code is always needed, also to change: that is what stops
# somebody from joining a school he does not belong to. Wrong codes are counted per student (10 per 15 minutes).
# Answers {"success", "school_id", "school_name", "changed"}; "changed" is false when it already was this school.
# NOTE: the Daily GK / exams / leaderboard of the NEW school are shown from now on; results of the old school stay
# in the database but belong to the old school.
@router.patch("/school")
def set_school(body: SchoolRequest, user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    try:
        cur.execute("SELECT school_id FROM public.profiles WHERE id = %s", (user["sub"],))
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Profile not found")
        current = str(row[0]) if row[0] is not None else None
        school = _school_from_code_for_user(cur, body.school_code, user["sub"])   # 400 wrong code, 429 too many wrong codes
        changed = school["id"] != current
        if changed:
            cur.execute("UPDATE public.profiles SET school_id = %s WHERE id = %s", (school["id"], user["sub"]))
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()
    return {"success": True, "school_id": school["id"], "school_name": school["name"], "changed": changed}

# ─── NEW: add or CHANGE the phone number ──────────────────
# Two steps, the same ones signup uses: POST /auth/phone/send-otp (an SMS code is sent) and POST /auth/phone/verify-otp
# (the code is checked; the phone counts as verified for 15 minutes). Then this call saves it. The server does not
# trust the app's word: the phone must really have passed the SMS check a moment ago. A phone is never unique.
@router.patch("/phone")
def set_phone(body: PhoneRequest, user=Depends(get_current_user), db=Depends(get_db)):
    phone = phone_otp.normalize_phone(body.phone)
    if len(phone.lstrip("+")) < 11:
        raise HTTPException(status_code=400, detail="Enter a valid mobile number.")
    if not phone_otp.is_recently_verified(db, phone):
        raise HTTPException(status_code=400, detail="Please verify this phone number with the SMS code first.")
    cur = db.cursor()
    try:
        cur.execute("UPDATE public.profiles SET phone = %s, phone_verified = true WHERE id = %s", (phone, user["sub"]))
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()
    return {"success": True, "phone": phone, "phone_verified": True}

# ─── NEW: CHANGE the email ────────────────────────────────
# Step 1  POST /profile/email/send-code {"email": new}   a 6-digit code is mailed to the NEW address
# Step 2  POST /profile/email/confirm   {"email": new, "otp": "123456"}   the email is changed
# The new address must not belong to another account. An account made with Google (no password) can not change its
# email here: Google signs in by email, so the account would be lost. The code is the same kind of code the signup
# screen uses ("verify"), valid 10 minutes, 5 wrong tries, one new code per minute.
@router.post("/email/send-code")
def email_send_code(body: EmailCodeRequest, user=Depends(get_current_user), db=Depends(get_db)):
    key = f"email-send:{user['sub']}"
    email_send_limiter.check(key)
    new_email = norm_email(body.email)
    cur = db.cursor()
    try:
        cur.execute("SELECT email, password_hash FROM app_auth.users WHERE id = %s", (user["sub"],))
        me = cur.fetchone()
        if not me:
            raise HTTPException(status_code=404, detail="Account not found")
        if not me[1]:
            raise HTTPException(status_code=400, detail="The email of an account made with Google can not be changed here.")
        if (me[0] or "").lower() == new_email:
            raise HTTPException(status_code=400, detail="That is already your email.")
        cur.execute("SELECT 1 FROM app_auth.users WHERE lower(email) = %s", (new_email,))
        if cur.fetchone():
            raise HTTPException(status_code=400, detail="This email is already used by another account.")
    finally:
        cur.close()
    if not issue_otp(db, new_email, "verify"):
        raise HTTPException(status_code=429, detail="A code was sent a moment ago. Check your inbox (and spam), or wait a minute and try again.")
    email_send_limiter.fail(key)
    return {"message": "A 6-digit code has been sent to the new email."}

@router.post("/email/confirm")
def email_confirm(body: EmailConfirmRequest, user=Depends(get_current_user), db=Depends(get_db)):
    key = f"email-verify:{user['sub']}"
    email_verify_limiter.check(key)
    new_email = norm_email(body.email)
    try:
        verify_otp(db, new_email, "verify", body.otp)      # marks the code used, does NOT commit
    except HTTPException:
        email_verify_limiter.fail(key)
        raise
    cur = db.cursor()
    try:
        cur.execute("UPDATE app_auth.users SET email = %s WHERE id = %s AND password_hash IS NOT NULL", (new_email, user["sub"]))
        if cur.rowcount == 0:
            db.rollback()
            raise HTTPException(status_code=400, detail="The email of this account can not be changed here.")
        db.commit()
    except psycopg2.errors.UniqueViolation:
        db.rollback()
        raise HTTPException(status_code=400, detail="This email is already used by another account.")
    except HTTPException:
        raise
    except Exception:
        db.rollback()
        raise
    finally:
        cur.close()
    email_verify_limiter.reset(key)
    return {"success": True, "email": new_email}

# ─── Get Badges ───────────────────────────────────────────
# First gives any badge the user has earned but not received yet (this also covers tests
# finished before badges existed), then returns all of the user's badges.
@router.get("/badges")
def get_badges(user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    try:
        safe_check_and_award_badges(cur, user["sub"])
        db.commit()
    except Exception:
        db.rollback()
        logger.warning("Badge award on profile load failed (ignored)", exc_info=True)

    cur.execute("""
        SELECT b.name, b.description, b.icon, ub.earned_at
        FROM public.user_badges ub
        JOIN public.badges b ON b.id = ub.badge_id
        WHERE ub.user_id = %s
        ORDER BY ub.earned_at DESC
    """, (user["sub"],))
    rows = cur.fetchall()
    cur.close()
    return [{"name": r[0], "description": r[1], "icon": r[2], "earned_at": str(r[3])} for r in rows]