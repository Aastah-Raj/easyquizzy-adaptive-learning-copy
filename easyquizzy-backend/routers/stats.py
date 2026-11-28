from fastapi import APIRouter, Depends, Header
from database import get_db
from routers.auth import verify_token

router = APIRouter(prefix="/stats", tags=["stats"])

def get_current_user(authorization: str = Header(...)):
    token = authorization.replace("Bearer ", "")
    return verify_token(token)

# ─── Get User Stats ───────────────────────────────────────
@router.get("/")
def get_stats(user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("""
        SELECT user_id, xp, level, current_streak, longest_streak, weekly_xp, league, last_active_date
        FROM public.user_stats WHERE user_id = %s
    """, (user["sub"],))
    row = cur.fetchone()
    cur.close()

    if not row:
        return {"user_id": user["sub"], "xp": 0, "level": 1, "current_streak": 0,
                "longest_streak": 0, "weekly_xp": 0, "league": "bronze", "last_active_date": None}

    return {
        "user_id": row[0], "xp": row[1], "level": row[2],
        "current_streak": row[3], "longest_streak": row[4],
        "weekly_xp": row[5], "league": row[6],
        "last_active_date": str(row[7]) if row[7] else None
    }

# ─── Get Entitlements ─────────────────────────────────────
# NEW (school plan): a student whose SCHOOL has paid (schools.paid_until in the future, school switched on) gets
# tier "premium" for as long as the school's plan lasts. Nothing is written to user_entitlements: the answer is
# worked out here every time, so a student who joins later is covered at once and nobody has to be switched off
# when the plan ends (the answer just goes back to what the student's own row says).
#   * a student who is already "pro" / "premium" on his own keeps that tier
#   * premium_until becomes the later of his own date and the school's date
#   * exam_passes / ai_credits / streak_freezes stay the student's own
# "via_school" is new and extra: true when the premium tier comes from the school.
@router.get("/entitlements")
def get_entitlements(user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("""
        SELECT e.tier, e.exam_passes, e.ai_credits, e.streak_freezes, e.premium_until,
               (s.paid_until IS NOT NULL AND s.paid_until > now()) AS school_paid,
               s.paid_until
        FROM public.profiles p
        LEFT JOIN public.user_entitlements e ON e.user_id = p.id
        LEFT JOIN public.schools s ON s.id = p.school_id AND s.is_active
        WHERE p.id = %s
    """, (user["sub"],))
    row = cur.fetchone()
    cur.close()

    if not row:
        return {"tier": "free", "exam_passes": [], "ai_credits": 0, "streak_freezes": 0, "premium_until": None,
                "via_school": False}

    tier = row[0] or "free"
    premium_until = row[4]
    via_school = False
    if row[5]:                                   # the school's plan is running
        school_until = row[6]
        if tier == "free":
            tier = "premium"
            via_school = True
        try:
            if premium_until is None or school_until > premium_until:
                premium_until = school_until
        except TypeError:                        # an own date of another type: show the school's date
            premium_until = school_until

    return {
        "tier": tier, "exam_passes": row[1] or [],
        "ai_credits": row[2] or 0, "streak_freezes": row[3] or 0,
        "premium_until": str(premium_until) if premium_until else None,
        "via_school": via_school,
    }

# ─── Leaderboard ──────────────────────────────────────────
# SCHOOLS: each school has its own leaderboard (a student sees only the players of his own school).
# CHANGED: you must be signed in. Before, anybody on the internet could download the top 50 players
# (their ids, names and pictures) without an account.
@router.get("/leaderboard")
def get_leaderboard(user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("SELECT school_id FROM public.profiles WHERE id = %s", (user["sub"],))
    me = cur.fetchone()
    if not me or me[0] is None:          # no school chosen yet: nobody to compare with
        cur.close()
        return []
    cur.execute("""
        SELECT us.user_id, p.display_name, p.avatar_url, us.xp, us.level, us.league, us.current_streak
        FROM public.user_stats us
        JOIN public.profiles p ON p.id = us.user_id
        WHERE p.school_id = %s
        ORDER BY us.xp DESC
        LIMIT 50
    """, (me[0],))
    rows = cur.fetchall()
    cur.close()
    return [{"user_id": r[0], "display_name": r[1], "avatar_url": r[2],
             "xp": r[3], "level": r[4], "league": r[5], "current_streak": r[6]} for r in rows]