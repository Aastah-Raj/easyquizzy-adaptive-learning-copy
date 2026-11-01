"""
otp_service.py - one-time codes by email, shared by "verify my email" and "forgot password".

 * the 6-digit code comes from `secrets` (not `random`) and only its HMAC is stored
 * a code expires after 10 minutes and allows 5 wrong guesses
 * a new code can be asked for once a minute, and at most 5 per hour per email and purpose

CHANGED in this version: how the email is SENT.
  Render's free plan blocks outbound SMTP (ports 25, 465 and 587), so the old "Gmail over SMTP" way
  cannot work there. Now the email goes out over HTTPS through the Brevo email API, which is not blocked.
  Environment variables (Render -> Environment):
      BREVO_API_KEY      the API key from Brevo (SMTP & API -> API keys)
      EMAIL_FROM         a sender address you verified in Brevo (Senders & IP -> Senders)
      EMAIL_FROM_NAME    optional, default "EasyQuizzy"
  If BREVO_API_KEY is missing the old SMTP way (SMTP_EMAIL / SMTP_APP_PASSWORD) is tried instead; that
  still works on your own laptop and on a paid Render instance (ports 465 / 587), but not on the free plan.
"""
import hashlib
import hmac
import logging
import os
import secrets
import smtplib
from email.mime.text import MIMEText

import httpx
from fastapi import HTTPException

log = logging.getLogger("otp")

OTP_EXPIRE_MINUTES = 10
OTP_MAX_ATTEMPTS = 5
RESEND_COOLDOWN_SECONDS = 60
MAX_SENDS_PER_HOUR = 5

SMTP_HOST = os.getenv("SMTP_HOST", "smtp.gmail.com")
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))

BREVO_URL = "https://api.brevo.com/v3/smtp/email"


def _hash(email: str, purpose: str, otp: str) -> str:
    key = os.getenv("SECRET_KEY", "").encode()
    return hmac.new(key, f"{purpose}:{email}:{otp}".encode(), hashlib.sha256).hexdigest()


def _send_via_brevo(api_key: str, to_email: str, subject: str, body: str) -> None:
    sender_email = os.getenv("EMAIL_FROM")
    if not sender_email:
        log.error("EMAIL_FROM is not set - Brevo needs a verified sender address.")
        raise HTTPException(status_code=502, detail="Email service is not configured.")
    payload = {
        "sender": {"name": os.getenv("EMAIL_FROM_NAME", "EasyQuizzy"), "email": sender_email},
        "to": [{"email": to_email}],
        "subject": subject,
        "textContent": body,
    }
    try:
        r = httpx.post(
            BREVO_URL, json=payload, timeout=15,
            headers={"api-key": api_key, "accept": "application/json", "content-type": "application/json"},
        )
    except httpx.HTTPError as e:
        log.error("Brevo request failed: %s", type(e).__name__)
        raise HTTPException(status_code=502, detail="Could not send the email right now. Please try again in a minute.")
    if r.status_code >= 300:
        # the text says what is wrong (e.g. sender not verified, key invalid); it never contains the key
        log.error("Brevo refused the email (HTTP %s): %s", r.status_code, r.text[:300])
        raise HTTPException(status_code=502, detail="Could not send the email right now. Please try again in a minute.")


def _send_via_smtp(to_email: str, subject: str, body: str) -> None:
    smtp_email = os.getenv("SMTP_EMAIL")
    smtp_password = os.getenv("SMTP_APP_PASSWORD")
    if not smtp_email or not smtp_password:
        log.error("No email service is configured (set BREVO_API_KEY + EMAIL_FROM, or SMTP_EMAIL + SMTP_APP_PASSWORD).")
        raise HTTPException(status_code=502, detail="Email service is not configured.")
    msg = MIMEText(body)
    msg["Subject"] = subject
    msg["From"] = smtp_email
    msg["To"] = to_email
    try:
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=15) as server:
            server.starttls()
            server.login(smtp_email, smtp_password)
            server.sendmail(smtp_email, [to_email], msg.as_string())
    except Exception as e:
        log.error("Sending email to %s over SMTP failed: %s", to_email, e)
        raise HTTPException(status_code=502, detail="Could not send the email right now. Please try again in a minute.")


def send_email(to_email: str, subject: str, body: str) -> None:
    """Sends a plain-text email. Raises HTTPException(502) if it could not be sent."""
    api_key = os.getenv("BREVO_API_KEY")
    if api_key:
        _send_via_brevo(api_key, to_email, subject, body)
    else:
        _send_via_smtp(to_email, subject, body)


_MAIL = {
    "verify": (
        "EasyQuizzy - Verify your email",
        "Hi,\n\nYour EasyQuizzy verification code is: {otp}\n\nIt is valid for {mins} minutes. "
        "If you did not create an account, you can ignore this email.\n\n- EasyQuizzy Team\n",
    ),
    "reset": (
        "EasyQuizzy - Password Reset OTP",
        "Hi,\n\nYour OTP to reset your EasyQuizzy password is: {otp}\n\nThis OTP is valid for {mins} minutes. "
        "If you didn't request this, please ignore this email.\n\n- EasyQuizzy Team\n",
    ),
}


def issue_otp(db, email: str, purpose: str) -> bool:
    """
    Creates a code and emails it. Returns False (and sends nothing) if a code was sent less than a minute
    ago or too many were sent this hour; the earlier code is still valid in that case.
    """
    cur = db.cursor()
    cur.execute(
        """
        SELECT count(*) FILTER (WHERE created_at > now() - interval '1 hour'),
               coalesce(bool_or(created_at > now() - make_interval(secs => %s)), false)
        FROM public.auth_otps WHERE email = %s AND purpose = %s
        """,
        (RESEND_COOLDOWN_SECONDS, email, purpose),
    )
    last_hour, in_cooldown = cur.fetchone()
    if in_cooldown or last_hour >= MAX_SENDS_PER_HOUR:
        cur.close()
        db.rollback()
        return False

    otp = f"{secrets.randbelow(1_000_000):06d}"
    cur.execute(
        "INSERT INTO public.auth_otps (email, purpose, otp_hash, expires_at) "
        "VALUES (%s, %s, %s, now() + make_interval(mins => %s))",
        (email, purpose, _hash(email, purpose, otp), OTP_EXPIRE_MINUTES),
    )
    db.commit()
    cur.close()

    subject, template = _MAIL[purpose]
    send_email(email, subject, template.format(otp=otp, mins=OTP_EXPIRE_MINUTES))
    return True


def verify_otp(db, email: str, purpose: str, otp: str) -> None:
    """
    Checks the newest unused, unexpired code. On success it is marked used but NOT committed: the caller
    commits together with its own change. A wrong guess is committed right away (so the counter sticks).
    """
    otp = (otp or "").strip()
    cur = db.cursor()
    cur.execute(
        """
        SELECT id, otp_hash, attempts FROM public.auth_otps
        WHERE email = %s AND purpose = %s AND NOT used AND expires_at > now()
        ORDER BY id DESC LIMIT 1 FOR UPDATE
        """,
        (email, purpose),
    )
    row = cur.fetchone()
    if not row:
        cur.close()
        db.rollback()
        raise HTTPException(status_code=400, detail="Invalid or expired code. Please request a new one.")
    otp_id, otp_hash, attempts = row
    if attempts >= OTP_MAX_ATTEMPTS:
        cur.close()
        db.rollback()
        raise HTTPException(status_code=400, detail="Too many wrong attempts. Please request a new code.")
    if not hmac.compare_digest(otp_hash, _hash(email, purpose, otp)):
        cur.execute("UPDATE public.auth_otps SET attempts = attempts + 1 WHERE id = %s", (otp_id,))
        db.commit()
        cur.close()
        raise HTTPException(status_code=400, detail="Invalid code")
    cur.execute("UPDATE public.auth_otps SET used = TRUE WHERE id = %s", (otp_id,))
    cur.close()