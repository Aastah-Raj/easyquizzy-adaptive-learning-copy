import math
from typing import List, Dict, Optional

from timeutil import today_ist

# ─── IRT 3PL Model ────────────────────────────────────────
def p3pl(theta: float, a: float, b: float, c: float) -> float:
    """
    3-Parameter Logistic Model.
    theta = user ability
    a = discrimination
    b = difficulty
    c = guessing parameter
    """
    return c + (1 - c) / (1 + math.exp(-a * (theta - b)))


def update_theta(theta: float, a: float, b: float, c: float, correct: bool) -> float:
    """
    Update user ability theta based on response.
    Uses simplified EAP (Expected A Posteriori) update.
    """
    p = p3pl(theta, a, b, c)
    learning_rate = 0.3
    return theta + learning_rate * (int(correct) - p)


def clamp_theta(theta: float) -> float:
    """Keep theta in valid range -4 to +4"""
    return max(-4.0, min(4.0, theta))


# ─── Score an Exam ────────────────────────────────────────
def score_exam(
    answers: List[Dict],
    questions: Dict,
    initial_theta: float = 0.0
) -> Dict:
    """
    Score an exam attempt using IRT.

    answers: list of {question_id, selected_index, time_ms}
    questions: dict of {id: {correct_index, topic, difficulty, irt_a, irt_b, irt_c, explanation}}

    Returns scoring result dict.
    """
    theta = initial_theta
    score = 0
    total = len(answers)
    topic_stats: Dict[str, Dict] = {}
    total_time = 0
    review = []

    for ans in answers:
        q = questions.get(ans["question_id"])
        if not q:
            continue

        correct_index = q["correct_index"]
        topic = q.get("topic", "General")
        difficulty = q.get("difficulty", 3)
        irt_a = float(q.get("irt_a") or 1.0)
        irt_b = float(q.get("irt_b") or 0.0)
        irt_c = float(q.get("irt_c") or 0.25)
        explanation = q.get("explanation")

        is_correct = ans.get("selected_index") == correct_index
        if is_correct:
            score += 1

        # Update theta with IRT
        theta = update_theta(theta, irt_a, irt_b, irt_c, is_correct)
        theta = clamp_theta(theta)

        # Track topic stats
        if topic not in topic_stats:
            topic_stats[topic] = {"correct": 0, "total": 0, "thetas": []}
        topic_stats[topic]["total"] += 1
        topic_stats[topic]["thetas"].append(theta)
        if is_correct:
            topic_stats[topic]["correct"] += 1

        total_time += ans.get("time_ms", 0)

        review.append({
            "question_id": ans["question_id"],
            "question": q.get("question", ""),
            "options": q.get("options", []),
            "correct_index": correct_index,
            "selected_index": ans.get("selected_index"),
            "is_correct": is_correct,
            "explanation": explanation,
            "topic": topic,
            "difficulty": difficulty,
        })

    accuracy = score / total if total > 0 else 0.0
    avg_time_ms = total_time // total if total > 0 else 0

    topic_breakdown = [
        {
            "topic": topic,
            "correct": stats["correct"],
            "total": stats["total"],
            "accuracy": stats["correct"] / stats["total"] if stats["total"] > 0 else 0,
            "mastery_theta": sum(stats["thetas"]) / len(stats["thetas"]) if stats["thetas"] else None,
        }
        for topic, stats in topic_stats.items()
    ]

    return {
        "score": score,
        "total": total,
        "accuracy": accuracy,
        "theta": theta,
        "avg_time_ms": avg_time_ms,
        "review": review,
        "topic_breakdown": topic_breakdown,
    }


# ─── XP Calculation ───────────────────────────────────────
def calculate_xp(
    score: int,
    total: int,
    accuracy: float,
    difficulty_avg: float = 2.5,
    streak: int = 0,
    is_gk: bool = False
) -> Dict:
    """
    Calculate XP earned from an exam attempt.
    """
    if is_gk:
        base_xp = score * 5
        bonus = 10 if accuracy == 1.0 else 0
        return {"base_xp": base_xp, "bonus_xp": bonus, "total_xp": base_xp + bonus, "reason": "gk"}

    # Base XP per correct answer scaled by difficulty
    base_xp = int(score * 10 * (difficulty_avg / 2.5))

    # Accuracy bonus
    accuracy_bonus = 0
    if accuracy >= 0.9:
        accuracy_bonus = 30
    elif accuracy >= 0.8:
        accuracy_bonus = 20
    elif accuracy >= 0.7:
        accuracy_bonus = 10

    # Streak bonus
    streak_bonus = min(streak * 2, 20)

    total_xp = base_xp + accuracy_bonus + streak_bonus

    return {
        "base_xp": base_xp,
        "bonus_xp": accuracy_bonus + streak_bonus,
        "total_xp": total_xp,
        "reason": f"score:{score}/{total} accuracy:{round(accuracy*100)}% streak:{streak}"
    }


# ─── Level Calculation ────────────────────────────────────
def xp_for_level(level: int) -> int:
    """XP required to reach a given level."""
    return (level - 1) ** 2 * 100


def level_from_xp(xp: int) -> int:
    """Calculate level from total XP."""
    level = 1
    while xp_for_level(level + 1) <= xp:
        level += 1
    return level


# ─── League Calculation ───────────────────────────────────
def league_from_xp(xp: int) -> str:
    """Assign league based on XP."""
    if xp >= 5000:
        return "diamond"
    elif xp >= 2000:
        return "gold"
    elif xp >= 1000:
        return "silver"
    else:
        return "bronze"


# ─── Streak Update ────────────────────────────────────────
def update_streak(last_active_date, current_streak: int, longest_streak: int) -> Dict:
    """
    Update streak based on last active date.
    Returns new streak values.
    CHANGED: "today" is the Indian day (timeutil.today_ist), not the server's clock.
    """
    from datetime import date

    today = today_ist()

    if last_active_date is None:
        return {"current_streak": 1, "longest_streak": max(1, longest_streak)}

    last = last_active_date if isinstance(last_active_date, date) and not hasattr(last_active_date, "hour") \
        else last_active_date.date()
    diff = (today - last).days

    if diff <= 0:
        # Already active today
        return {"current_streak": current_streak, "longest_streak": longest_streak}
    elif diff == 1:
        # Consecutive day
        new_streak = current_streak + 1
        return {"current_streak": new_streak, "longest_streak": max(new_streak, longest_streak)}
    else:
        # Streak broken
        return {"current_streak": 1, "longest_streak": longest_streak}