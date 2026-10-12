"""
badges.py  (put it next to progress.py)

Gives badges. Called from two places:
  * progress.award_xp()          -> right after a practice test / Daily GK is submitted
  * routers/profile.py /badges   -> every time the Profile screen opens
                                    (so badges for tests you already finished are given too)

It is safe to call as often as you like: a user can never get the same badge twice
(user_badges has UNIQUE(user_id, badge_id)), and the badge rows themselves are created
here if they are missing, so nothing has to be inserted by hand.

If anything goes wrong inside the badge check, it is rolled back to a SAVEPOINT and an empty
list is returned: a problem with badges can NEVER break saving a test result or XP.

The `icon` column holds an emoji (the app prints it as text).
To rename a badge or change its emoji later, just UPDATE the badges table: existing rows are
never overwritten by this file.

NEW: Daily GK badges (gk_first, gk_5, gk_25, gk_perfect) are handled here too, so GK and
practice tests use ONE badge system.
"""
import json
import logging

logger = logging.getLogger(__name__)

# code, name, description, icon (emoji written as escapes), criteria (documentation only)
BADGE_DEFS = [
    ("first_steps", "First Steps", "Completed your first practice test",
     "\U0001F331", {"type": "tests_taken", "min": 1}),
    ("perfect_score", "Perfect Score", "Scored 100% in a test of 5 or more questions",
     "\U0001F4AF", {"type": "perfect_test", "min_questions": 5}),
    ("quiz_veteran", "Quiz Veteran", "Completed 10 practice tests",
     "\U0001F393", {"type": "tests_taken", "min": 10}),
    ("on_fire", "On Fire", "Reached a 3-day streak",
     "\U0001F525", {"type": "streak", "min": 3}),
    ("week_warrior", "Week Warrior", "Reached a 7-day streak",
     "\U0001F3C6", {"type": "streak", "min": 7}),
    ("level_5", "Level 5", "Reached level 5",
     "\u2B50", {"type": "level", "min": 5}),
    ("battle_winner", "Battle Winner", "Won a 1v1 battle",
     "\u2694\uFE0F", {"type": "battle_wins", "min": 1}),
    # ── NEW: Daily GK badges ──
    ("gk_first", "GK Starter", "Completed your first Daily GK",
     "\U0001F4F0", {"type": "gk_attempts", "min": 1}),
    ("gk_5", "GK Regular", "Completed 5 Daily GK quizzes",
     "\U0001F5DE\uFE0F", {"type": "gk_attempts", "min": 5}),
    ("gk_25", "GK Master", "Completed 25 Daily GK quizzes",
     "\U0001F9E0", {"type": "gk_attempts", "min": 25}),
    ("gk_perfect", "GK Perfectionist", "Scored full marks in a Daily GK",
     "\U0001F3AF", {"type": "gk_perfect"}),
]


def _ensure_badge_rows(cur):
    for code, name, description, icon, criteria in BADGE_DEFS:
        cur.execute(
            """INSERT INTO public.badges (code, name, description, icon, criteria)
               VALUES (%s, %s, %s, %s, %s::jsonb)
               ON CONFLICT (code) DO NOTHING""",
            (code, name, description, icon, json.dumps(criteria)),
        )


def _earned_codes(cur, user_id: str) -> list:
    """Which badge codes this user qualifies for right now."""
    cur.execute(
        """SELECT count(*),
                  count(*) FILTER (WHERE total >= 5 AND score = total)
           FROM public.exam_attempts
           WHERE user_id = %s AND status = 'submitted'""",
        (user_id,),
    )
    tests, perfect = cur.fetchone()
    tests, perfect = tests or 0, perfect or 0

    cur.execute(
        "SELECT level, current_streak, longest_streak FROM public.user_stats WHERE user_id = %s",
        (user_id,),
    )
    row = cur.fetchone()
    level, cur_streak, longest = (row if row else (0, 0, 0))
    level, cur_streak, longest = level or 0, cur_streak or 0, longest or 0
    streak = max(cur_streak, longest)

    cur.execute(
        "SELECT count(*) FROM public.match_rooms WHERE winner_id = %s AND status = 'finished'",
        (user_id,),
    )
    wins = cur.fetchone()[0] or 0

    # NEW: Daily GK numbers
    cur.execute(
        """SELECT count(*),
                  count(*) FILTER (WHERE total >= 5 AND score = total)
           FROM public.gk_attempts
           WHERE user_id = %s""",
        (user_id,),
    )
    gk_total, gk_perfect = cur.fetchone()
    gk_total, gk_perfect = gk_total or 0, gk_perfect or 0

    codes = []
    if tests >= 1:
        codes.append("first_steps")
    if perfect >= 1:
        codes.append("perfect_score")
    if tests >= 10:
        codes.append("quiz_veteran")
    if streak >= 3:
        codes.append("on_fire")
    if streak >= 7:
        codes.append("week_warrior")
    if level >= 5:
        codes.append("level_5")
    if wins >= 1:
        codes.append("battle_winner")
    # NEW: Daily GK badges
    if gk_total >= 1:
        codes.append("gk_first")
    if gk_total >= 5:
        codes.append("gk_5")
    if gk_total >= 25:
        codes.append("gk_25")
    if gk_perfect >= 1:
        codes.append("gk_perfect")
    return codes


def _check_and_award(cur, user_id: str) -> list:
    _ensure_badge_rows(cur)
    codes = _earned_codes(cur, user_id)
    if not codes:
        return []
    cur.execute(
        """INSERT INTO public.user_badges (user_id, badge_id)
           SELECT %s, b.id FROM public.badges b WHERE b.code = ANY(%s)
           ON CONFLICT (user_id, badge_id) DO NOTHING
           RETURNING badge_id""",
        (user_id, codes),
    )
    new_ids = [str(r[0]) for r in cur.fetchall()]
    if not new_ids:
        return []
    cur.execute(
        """SELECT code, name, description, icon FROM public.badges
           WHERE id = ANY(%s::uuid[]) ORDER BY name""",
        (new_ids,),
    )
    return [{"code": r[0], "name": r[1], "description": r[2], "icon": r[3]} for r in cur.fetchall()]


def safe_check_and_award_badges(cur, user_id: str) -> list:
    """Gives every badge the user has newly earned and returns those new badges
    ([{code, name, description, icon}, ...]). Never raises, never breaks the caller's transaction.
    The caller commits."""
    cur.execute("SAVEPOINT badge_check")
    try:
        new_badges = _check_and_award(cur, str(user_id))
        cur.execute("RELEASE SAVEPOINT badge_check")
        return new_badges
    except Exception:
        logger.warning("Badge check failed (ignored)", exc_info=True)
        cur.execute("ROLLBACK TO SAVEPOINT badge_check")
        return []