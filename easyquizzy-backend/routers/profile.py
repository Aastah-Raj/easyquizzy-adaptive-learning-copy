from fastapi import APIRouter, HTTPException, Depends, Header
from pydantic import BaseModel
from typing import List, Optional
from database import get_db
from routers.auth import verify_token, school_code_user_limiter
from badges import safe_check_and_award_badges
from school_service import school_from_code
import logging

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/profile", tags=["profile"])

UI_MODES = ("standard", "gamified")
MAX_NAME_CHARS = 60
MAX_EXAMS = 12
MAX_EXAM_CHARS = 60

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
        SELECT display_name, ui_mode, target_exams, onboarded, avatar_url, school_id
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
        "school_id": str(row[5]) if row[5] else None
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