from fastapi import APIRouter, HTTPException, Depends
from pydantic import BaseModel, EmailStr
import random
import string
import smtplib
from email.mime.text import MIMEText
from datetime import datetime, timedelta
import os
import bcrypt
from database import get_db
from dotenv import load_dotenv

load_dotenv()

router = APIRouter(prefix="/auth", tags=["auth"])

SMTP_EMAIL = os.getenv("SMTP_EMAIL")
SMTP_APP_PASSWORD = os.getenv("SMTP_APP_PASSWORD")

OTP_EXPIRE_MINUTES = 10


# ─── Models ───────────────────────────────────────────────
class ForgotPasswordRequest(BaseModel):
    email: EmailStr

class ResetPasswordRequest(BaseModel):
    email: EmailStr
    otp: str
    new_password: str


# ─── Helper: create table if not exists ───────────────────
def ensure_otp_table(db):
    cur = db.cursor()
    cur.execute("""
        CREATE TABLE IF NOT EXISTS public.password_reset_otps (
            id SERIAL PRIMARY KEY,
            email TEXT NOT NULL,
            otp TEXT NOT NULL,
            expires_at TIMESTAMP NOT NULL,
            used BOOLEAN DEFAULT FALSE
        )
    """)
    db.commit()
    cur.close()


# ─── Helper: send email ───────────────────────────────────
def send_otp_email(to_email: str, otp: str):
    if not SMTP_EMAIL or not SMTP_APP_PASSWORD:
        raise HTTPException(status_code=500, detail="Email service not configured")

    subject = "EasyQuizzy - Password Reset OTP"
    body = f"""
Hi,

Your OTP to reset your EasyQuizzy password is: {otp}

This OTP is valid for {OTP_EXPIRE_MINUTES} minutes. If you didn't request this, please ignore this email.

- EasyQuizzy Team
"""
    msg = MIMEText(body)
    msg["Subject"] = subject
    msg["From"] = SMTP_EMAIL
    msg["To"] = to_email

    try:
        with smtplib.SMTP("smtp.gmail.com", 587) as server:
            server.starttls()
            server.login(SMTP_EMAIL, SMTP_APP_PASSWORD)
            server.sendmail(SMTP_EMAIL, [to_email], msg.as_string())
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to send email: {str(e)}")


# ─── Forgot Password: send OTP ────────────────────────────
@router.post("/forgot-password")
def forgot_password(body: ForgotPasswordRequest, db=Depends(get_db)):
    ensure_otp_table(db)

    cur = db.cursor()
    cur.execute("SELECT id FROM app_auth.users WHERE email = %s", (body.email,))
    user = cur.fetchone()
    if not user:
        cur.close()
        raise HTTPException(status_code=404, detail="No account found with this email")

    otp = "".join(random.choices(string.digits, k=6))
    expires_at = datetime.utcnow() + timedelta(minutes=OTP_EXPIRE_MINUTES)

    cur.execute(
        "INSERT INTO public.password_reset_otps (email, otp, expires_at) VALUES (%s, %s, %s)",
        (body.email, otp, expires_at)
    )
    db.commit()
    cur.close()

    send_otp_email(body.email, otp)

    return {"message": "OTP sent to your email"}


# ─── Reset Password: verify OTP + set new password ────────
@router.post("/reset-password")
def reset_password(body: ResetPasswordRequest, db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("""
        SELECT id, expires_at, used FROM public.password_reset_otps
        WHERE email = %s AND otp = %s
        ORDER BY id DESC LIMIT 1
    """, (body.email, body.otp))
    row = cur.fetchone()

    if not row:
        cur.close()
        raise HTTPException(status_code=400, detail="Invalid OTP")

    otp_id, expires_at, used = row

    if used:
        cur.close()
        raise HTTPException(status_code=400, detail="OTP already used")

    if datetime.utcnow() > expires_at:
        cur.close()
        raise HTTPException(status_code=400, detail="OTP expired")

    hashed = bcrypt.hashpw(body.new_password.encode(), bcrypt.gensalt()).decode()
    cur.execute("UPDATE app_auth.users SET password_hash = %s WHERE email = %s", (hashed, body.email))
    cur.execute("UPDATE public.password_reset_otps SET used = TRUE WHERE id = %s", (otp_id,))
    db.commit()
    cur.close()

    return {"message": "Password reset successfully"}