"""
routers/password_reset.py - "forgot password" with a 6-digit code (same two endpoints as before).

What changed: emails are lower-cased; the new password gets the same checks as signup; the code comes
from `secrets`, is stored hashed, expires after 10 minutes and allows 5 wrong guesses; "no account with
this email" is no longer revealed; a successful reset also counts as email verification (the person
just proved they own the mailbox).
"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
import bcrypt

from database import get_db
from otp_service import issue_otp, verify_otp
from routers.auth import check_password, norm_email

router = APIRouter(prefix="/auth", tags=["auth"])


class ForgotPasswordRequest(BaseModel):
    email: str


class ResetPasswordRequest(BaseModel):
    email: str
    otp: str
    new_password: str


@router.post("/forgot-password")
def forgot_password(body: ForgotPasswordRequest, db=Depends(get_db)):
    email = norm_email(body.email)
    cur = db.cursor()
    cur.execute("SELECT 1 FROM app_auth.users WHERE lower(email) = %s", (email,))
    exists = cur.fetchone()
    cur.close()
    if exists:
        issue_otp(db, email, "reset")  # nothing is sent if a code went out less than a minute ago
    # same answer whether or not the account exists
    return {"message": "If an account exists for this email, an OTP has been sent."}


@router.post("/reset-password")
def reset_password(body: ResetPasswordRequest, db=Depends(get_db)):
    email = norm_email(body.email)
    new_password = check_password(body.new_password)
    verify_otp(db, email, "reset", body.otp)

    hashed = bcrypt.hashpw(new_password.encode(), bcrypt.gensalt()).decode()
    cur = db.cursor()
    cur.execute(
        "UPDATE app_auth.users SET password_hash = %s, email_verified = true, "
        "email_verified_at = coalesce(email_verified_at, now()) WHERE lower(email) = %s",
        (hashed, email),
    )
    if cur.rowcount == 0:
        db.rollback()
        cur.close()
        raise HTTPException(status_code=400, detail="Invalid or expired code. Please request a new one.")
    db.commit()
    cur.close()
    return {"message": "Password reset successfully"}