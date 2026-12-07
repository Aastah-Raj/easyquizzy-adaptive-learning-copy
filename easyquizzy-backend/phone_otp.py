"""
phone_otp.py - phone number verification via MSG91 SMS OTP, same account/auth key as innervoice-app
(MyCosmio) per the user's choice, but with EasyQuizzy's own SMS template (MSG91_TEMPLATE_ID), so the
text message says "EasyQuizzy" and not "MyCosmio".

Ported from innervoice-app's supabase/functions/send-msg91-otp and verify-msg91-otp (same hashing /
throttle / expiry logic, just in Python against our own Postgres instead of a Supabase Edge Function).

Unlike email, the phone number is NOT unique across accounts (two students can share a household
phone) - routers/auth.py never checks app_auth.users or public.profiles for an existing phone, only
that THIS phone was actually verified a moment ago (is_recently_verified), so the signup flow can't be
skipped by just claiming a number is verified.
"""
import hashlib
import logging
import os
import secrets
from datetime import datetime, timedelta, timezone

import httpx
from fastapi import HTTPException

log = logging.getLogger("phone_otp")

MSG91_AUTH_KEY = os.getenv("MSG91_AUTH_KEY", "")
MSG91_TEMPLATE_ID = os.getenv("MSG91_TEMPLATE_ID", "")
OTP_TTL_MINUTES = 10
MAX_ATTEMPTS = 5
RESEND_COOLDOWN_SECONDS = 30

PHONE_OTP_STEPS = [
    """
    CREATE TABLE IF NOT EXISTS public.phone_otps (
        phone       text        PRIMARY KEY,
        otp_hash    text        NOT NULL,
        expires_at  timestamptz NOT NULL,
        attempts    integer     NOT NULL DEFAULT 0,
        sent_at     timestamptz NOT NULL DEFAULT now()
    )
    """,
    # A short-lived record that THIS phone passed its OTP check a moment ago - signup reads this
    # instead of trusting the app's own "I verified it" flag (same idea as mycosmio's verified_phones).
    """
    CREATE TABLE IF NOT EXISTS public.verified_phones (
        phone        text        PRIMARY KEY,
        verified_at  timestamptz NOT NULL DEFAULT now()
    )
    """,
    # Collected at signup, shown on the profile - never unique (two students, one household phone).
    "ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS phone text",
    "ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS phone_verified boolean NOT NULL DEFAULT false",
]


def normalize_phone(raw: str) -> str:
    """'9876543210' / '+91 98765 43210' / '91-9876543210' -> '+919876543210'. Assumes India (+91) when
    no country code is given, same default innervoice-app's AuthScreen uses."""
    digits = "".join(ch for ch in (raw or "") if ch.isdigit() or ch == "+")
    if digits.startswith("+"):
        return digits
    if len(digits) == 10:
        return f"+91{digits}"
    if len(digits) == 12 and digits.startswith("91"):
        return f"+{digits}"
    return f"+{digits}" if digits else ""


def _digits_only(phone_e164: str) -> str:
    """MSG91's Flow API wants the number WITHOUT the leading '+'."""
    return phone_e164.lstrip("+")


def _hash_otp(otp: str, phone_digits: str) -> str:
    pepper = os.getenv("SECRET_KEY", "")  # same server-only secret already used for JWTs
    return hashlib.sha256(f"{otp}:{phone_digits}:{pepper}".encode()).hexdigest()


def send_otp(conn, phone_raw: str) -> None:
    """Generates a 6-digit code, texts it via MSG91, stores its hash. Raises HTTPException on any
    failure (invalid number, resend too soon, MSG91 itself failing) - the caller does not need to
    catch anything else."""
    if not MSG91_AUTH_KEY or not MSG91_TEMPLATE_ID:
        raise HTTPException(status_code=503, detail="Phone verification is not configured yet.")

    phone = normalize_phone(phone_raw)
    digits = _digits_only(phone)
    if len(digits) < 11:  # country code + at least 10 digits
        raise HTTPException(status_code=400, detail="Enter a valid mobile number.")

    cur = conn.cursor()
    cur.execute("SELECT sent_at FROM public.phone_otps WHERE phone = %s", (phone,))
    row = cur.fetchone()
    if row and (datetime.now(timezone.utc) - row[0]) < timedelta(seconds=RESEND_COOLDOWN_SECONDS):
        cur.close()
        raise HTTPException(status_code=429, detail="Please wait a few seconds before requesting another code.")

    otp = f"{secrets.randbelow(900000) + 100000}"
    otp_hash = _hash_otp(otp, digits)

    try:
        r = httpx.post(
            "https://control.msg91.com/api/v5/flow",
            headers={"authkey": MSG91_AUTH_KEY, "Content-Type": "application/json", "accept": "application/json"},
            json={
                "template_id": MSG91_TEMPLATE_ID, "short_url": "0", "realTimeResponse": "1",
                "recipients": [{"mobiles": digits, "OTP": otp}],
            },
            timeout=20,
        )
        body = r.json() if r.content else {}
    except httpx.HTTPError as e:
        cur.close()
        log.error("MSG91 request failed: %s", e)
        raise HTTPException(status_code=502, detail="Could not send the code. Please try again.")

    if r.status_code >= 400 or body.get("type") == "error":
        cur.close()
        log.error("MSG91 refused to send an OTP (HTTP %s): %s", r.status_code, body)
        raise HTTPException(status_code=502, detail="Could not send the code. Please try again.")

    expires_at = datetime.now(timezone.utc) + timedelta(minutes=OTP_TTL_MINUTES)
    cur.execute(
        "INSERT INTO public.phone_otps (phone, otp_hash, expires_at, attempts, sent_at) "
        "VALUES (%s, %s, %s, 0, now()) "
        "ON CONFLICT (phone) DO UPDATE SET otp_hash = %s, expires_at = %s, attempts = 0, sent_at = now()",
        (phone, otp_hash, expires_at, otp_hash, expires_at),
    )
    conn.commit()
    cur.close()


def verify_otp(conn, phone_raw: str, otp_raw: str) -> None:
    """Raises HTTPException(400) for an expired/wrong/too-many-tries code. On success, marks the
    phone verified (public.verified_phones) and returns normally."""
    phone = normalize_phone(phone_raw)
    digits = _digits_only(phone)
    otp = "".join(ch for ch in (otp_raw or "") if ch.isdigit())

    cur = conn.cursor()
    cur.execute("SELECT otp_hash, expires_at, attempts FROM public.phone_otps WHERE phone = %s", (phone,))
    row = cur.fetchone()
    if not row or row[1] < datetime.now(timezone.utc):
        cur.close()
        raise HTTPException(status_code=400, detail="Code expired. Please request a new one.")
    otp_hash, _, attempts = row
    if attempts >= MAX_ATTEMPTS:
        cur.close()
        raise HTTPException(status_code=400, detail="Too many attempts. Please request a new code.")

    if _hash_otp(otp, digits) != otp_hash:
        cur.execute("UPDATE public.phone_otps SET attempts = attempts + 1 WHERE phone = %s", (phone,))
        conn.commit()
        cur.close()
        raise HTTPException(status_code=400, detail="Incorrect code.")

    cur.execute("DELETE FROM public.phone_otps WHERE phone = %s", (phone,))
    cur.execute(
        "INSERT INTO public.verified_phones (phone, verified_at) VALUES (%s, now()) "
        "ON CONFLICT (phone) DO UPDATE SET verified_at = now()",
        (phone,),
    )
    conn.commit()
    cur.close()


def is_recently_verified(conn, phone_raw: str, within_minutes: int = 15) -> bool:
    """Used by /auth/signup: true only if THIS phone passed verify_otp in the last few minutes -
    never trusts the app's own claim that it did."""
    phone = normalize_phone(phone_raw)
    if not phone:
        return False
    cur = conn.cursor()
    cur.execute(
        "SELECT verified_at FROM public.verified_phones "
        "WHERE phone = %s AND verified_at > now() - (%s || ' minutes')::interval",
        (phone, within_minutes),
    )
    row = cur.fetchone()
    cur.close()
    return row is not None
