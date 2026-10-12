from fastapi import APIRouter, HTTPException, Depends, Header
from pydantic import BaseModel
from typing import List, Optional
from database import get_db
from routers.auth import verify_token
from badges import safe_check_and_award_badges
import logging

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/profile", tags=["profile"])

def get_current_user(authorization: str = Header(...)):
    token = authorization.replace("Bearer ", "")
    return verify_token(token)

class OnboardRequest(BaseModel):
    target_exams: List[str]
    ui_mode: str = "standard"

class UpdateProfileRequest(BaseModel):
    display_name: Optional[str] = None
    ui_mode: Optional[str] = None

# ─── Get Profile ──────────────────────────────────────────
@router.get("/")
def get_profile(user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("""
        SELECT display_name, ui_mode, target_exams, onboarded, avatar_url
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
        "avatar_url": row[4]
    }

# ─── Onboard ──────────────────────────────────────────────
@router.patch("/onboard")
def onboard(body: OnboardRequest, user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("""
        UPDATE public.profiles
        SET target_exams = %s, ui_mode = %s, onboarded = true
        WHERE id = %s
    """, (body.target_exams, body.ui_mode, user["sub"]))
    db.commit()
    cur.close()
    return {"success": True, "ui_mode": body.ui_mode, "target_exams": body.target_exams}

# ─── Update Profile ───────────────────────────────────────
@router.patch("/")
def update_profile(body: UpdateProfileRequest, user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    if body.display_name is not None:
        cur.execute("UPDATE public.profiles SET display_name = %s WHERE id = %s", (body.display_name, user["sub"]))
    if body.ui_mode is not None:
        cur.execute("UPDATE public.profiles SET ui_mode = %s WHERE id = %s", (body.ui_mode, user["sub"]))
    db.commit()
    cur.close()
    return {"success": True}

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