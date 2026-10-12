"""
progress.py

One place that gives XP and updates level, streak and league. Both the Practice
quiz (routers/quiz.py) and Daily GK (routers/gk.py) call it, so they never
disagree. It uses update_streak() and league_from_xp() from scoring_service.py,
which existed in the project but was never used.

Level keeps the formula the app already shows (100 XP per level:
910 XP -> Level 10, "90 XP to level 11"), so the UI does not change.

NEW: after XP / streak / level are saved it also gives any badges the user has just earned
(see badges.py). The newly earned badges come back in the result under "new_badges".

CHANGED: "today" is the Indian day (timeutil.today_ist), not the server's clock.
"""
from services.scoring_service import update_streak, league_from_xp
from badges import safe_check_and_award_badges
from timeutil import today_ist


def award_xp(cur, user_id: str, xp_earned: int) -> dict:
    """Adds XP and updates streak / level / league for this user. Caller commits."""
    today = today_ist()
    cur.execute(
        """SELECT xp, current_streak, longest_streak, last_active_date, weekly_xp
           FROM public.user_stats WHERE user_id = %s FOR UPDATE""",
        (user_id,),
    )
    row = cur.fetchone()

    if row is None:
        xp, cur_streak, longest, last_active, weekly = 0, 0, 0, None, 0
    else:
        xp, cur_streak, longest, last_active, weekly = row
        xp, cur_streak, longest, weekly = xp or 0, cur_streak or 0, longest or 0, weekly or 0

    streak = update_streak(last_active, cur_streak, longest)
    new_xp = xp + xp_earned
    new_weekly = weekly + xp_earned
    level = max(1, new_xp // 100 + 1)
    league = league_from_xp(new_xp)

    cur.execute(
        """INSERT INTO public.user_stats
             (user_id, xp, level, current_streak, longest_streak, weekly_xp, league, last_active_date)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (user_id) DO UPDATE SET
             xp = EXCLUDED.xp, level = EXCLUDED.level,
             current_streak = EXCLUDED.current_streak, longest_streak = EXCLUDED.longest_streak,
             weekly_xp = EXCLUDED.weekly_xp, league = EXCLUDED.league,
             last_active_date = EXCLUDED.last_active_date""",
        (user_id, new_xp, level, streak["current_streak"], streak["longest_streak"], new_weekly, league, today),
    )

    # badges: runs in the same transaction, can never break the XP above (uses a SAVEPOINT)
    new_badges = safe_check_and_award_badges(cur, user_id)

    return {
        "xp": new_xp, "level": level, "league": league,
        "current_streak": streak["current_streak"], "longest_streak": streak["longest_streak"],
        "new_badges": new_badges,
    }