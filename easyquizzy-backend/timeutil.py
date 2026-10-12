"""
timeutil.py  (NEW file - put it next to progress.py, in the backend root)

"Today" for Daily GK and for streaks must be the SAME day for every user, and it must be the
Indian day. date.today() uses the SERVER's clock: on Render that is usually UTC, so the Daily GK
changed at 5:30 am IST and streaks broke at the wrong hour.

India has no daylight saving, so a fixed +05:30 offset is exact (and needs no tzdata package,
which Windows does not ship).
"""
from datetime import date, datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))


def today_ist() -> date:
    return datetime.now(IST).date()