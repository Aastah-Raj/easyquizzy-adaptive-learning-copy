"""
routers/auth.py - sign up / sign in / email verification / Google / me.

What changed (Step 1):
  * No ALTER TABLE on login any more: the columns are created once at startup (migrations.py).
  * /auth/me reads the token from the "Authorization: Bearer ..." header, not from the URL.
  * Passwords: 8 to 72 bytes. Emails are lower-cased everywhere ("Test@x.com" == "test@x.com").
  * Sign-in is rate limited (wrong passwords) and signup too.
  * Email must be verified with a 6-digit code (new users AND users who already existed).
    Signup / signin return {"verification_required": true} instead of a token until that is done.
    Old tokens (made before this change) are refused, so everybody signs in once and verifies.
  * Google: the app (native Google sign-in) sends Google's ID token to /auth/google/id-token and the server
    verifies it with Google's public keys. "onboarded" now comes from the database; Google's own verified
    email counts as verified. The old code-exchange routes (/google/url, /google/callback) and the
    GOOGLE_CLIENT_SECRET / GOOGLE_REDIRECT_URI settings are gone.
  * /auth/guest is removed.
  * The Google route is a normal (sync) function, so it no longer blocks the server.

NEW (schools):
  * A student joins a school with its JOIN CODE (the school / teacher gives it out; see add_school.py). There is NO
    public list of schools any more.
  * POST /auth/check-school-code  {"code": "K7M2-QX9P"} -> {"school_name": "..."}  so the signup screen can show
                               "You are joining Sunrise School" before the student goes on. Wrong codes are rate limited.
  * POST /auth/signup          takes an optional "school_code". A student who signs up without one (or with Google)
                               enters it later with PATCH /profile/school (or in /profile/onboard).
  * login answers and /auth/me now carry "school_id" (and /auth/me "school_name").

Set EMAIL_VERIFICATION_REQUIRED=false on Render to switch the verification step off (emergency switch,
for example if the email service is down).
"""
import logging
import os
import threading
import time
import uuid
from collections import deque
from datetime import datetime, timedelta, timezone
from typing import Optional

import bcrypt
import psycopg2
from dotenv import load_dotenv
from email_validator import EmailNotValidError, validate_email
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from google.auth.exceptions import GoogleAuthError, TransportError
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token
from jose import JWTError, jwt
from pydantic import BaseModel

from database import get_db
from otp_service import issue_otp, verify_otp
import phone_otp
from school_service import school_from_code

load_dotenv()
log = logging.getLogger("auth")

router = APIRouter(prefix="/auth", tags=["auth"])

SECRET_KEY = os.getenv("SECRET_KEY", "")
if not SECRET_KEY or SECRET_KEY == "changeme":
    # A missing/default key would let anybody forge login tokens, so the server refuses to start.
    raise RuntimeError("SECRET_KEY is not set (or is 'changeme'). Set a long random value in the environment.")
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 60 * 24 * 7

# The WEB client ID from Google Cloud (the same one the app passes as webClientId). The ID token the app
# gets from Google is made for exactly this audience.
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID")


def _verification_required() -> bool:
    return os.getenv("EMAIL_VERIFICATION_REQUIRED", "true").strip().lower() != "false"


# ─── JWT ──────────────────────────────────────────────────
def create_token(user_id: str, email: str, is_guest: bool = False):
    """Only called for a person whose email is verified ("ev": true)."""
    expire = datetime.now(timezone.utc) + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    return jwt.encode(
        {"sub": user_id, "email": email, "is_guest": is_guest, "ev": True, "exp": expire},
        SECRET_KEY, algorithm=ALGORITHM,
    )


def verify_token(token: str):
    """Used by every router. Tokens without ev=true (made before email verification existed) are refused."""
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except JWTError:
        raise HTTPException(status_code=401, detail="Invalid token")
    if not payload.get("sub") or payload.get("ev") is not True:
        raise HTTPException(status_code=401, detail="Session expired. Please sign in again.")
    return payload


def _token_from_header(authorization: Optional[str]) -> str:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing token")
    return authorization[7:].strip()


# ─── Input checks ─────────────────────────────────────────
def norm_email(raw: Optional[str]) -> str:
    try:
        v = validate_email((raw or "").strip(), check_deliverability=False)
        email = (getattr(v, "normalized", None) or v.email).lower()
    except EmailNotValidError:
        raise HTTPException(status_code=400, detail="Please enter a valid email address")
    if len(email) > 254:
        raise HTTPException(status_code=400, detail="Please enter a valid email address")
    return email


def check_password(password: Optional[str]) -> str:
    password = password or ""
    if len(password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters")
    if len(password.encode()) > 72:  # bcrypt only looks at the first 72 bytes
        raise HTTPException(status_code=400, detail="Password is too long (maximum 72 characters)")
    return password


# ─── Rate limit (wrong passwords) ─────────────────────────
# Kept in the server's memory: it resets when the server restarts or wakes up. It stops guessing
# bots; it is not a replacement for a firewall.
class _FailureLimiter:
    def __init__(self, max_fails: int, window_seconds: int):
        self.max_fails = max_fails
        self.window = window_seconds
        self._hits: dict[str, deque] = {}
        self._lock = threading.Lock()

    def _prune(self, key: str, now: float) -> deque:
        q = self._hits.get(key)
        if q is None:
            return deque()
        while q and now - q[0] > self.window:
            q.popleft()
        if not q:
            self._hits.pop(key, None)
        return q

    def check(self, key: str) -> None:
        now = time.monotonic()
        with self._lock:
            q = self._prune(key, now)
            if len(q) >= self.max_fails:
                wait = max(1, int(self.window - (now - q[0])))
                mins = (wait + 59) // 60
                raise HTTPException(
                    status_code=429,
                    detail=f"Too many attempts. Please try again in {mins} minute{'s' if mins != 1 else ''}.",
                )

    def fail(self, key: str) -> None:
        now = time.monotonic()
        with self._lock:
            if len(self._hits) > 5000:
                for k in list(self._hits):
                    self._prune(k, now)
            q = self._prune(key, now)
            q.append(now)
            self._hits[key] = q

    def reset(self, key: str) -> None:
        with self._lock:
            self._hits.pop(key, None)


signin_limiter = _FailureLimiter(max_fails=8, window_seconds=15 * 60)     # per email
ip_limiter = _FailureLimiter(max_fails=40, window_seconds=15 * 60)        # per IP (wrong passwords)
# Many students of ONE school sign up from the same wifi / mobile-network address, so these limits are generous.
# Override with SIGNUPS_PER_IP_PER_HOUR / SCHOOL_CODE_TRIES_PER_IP (per 15 minutes).
signup_limiter = _FailureLimiter(max_fails=int(os.getenv("SIGNUPS_PER_IP_PER_HOUR", "300")), window_seconds=60 * 60)   # signups per IP per hour
verify_limiter = _FailureLimiter(max_fails=20, window_seconds=15 * 60)    # wrong codes per email
school_code_limiter = _FailureLimiter(max_fails=int(os.getenv("SCHOOL_CODE_TRIES_PER_IP", "100")), window_seconds=15 * 60)  # wrong SCHOOL codes per IP
school_code_user_limiter = _FailureLimiter(max_fails=10, window_seconds=15 * 60)   # wrong SCHOOL codes per signed-in student
phone_otp_send_limiter = _FailureLimiter(max_fails=10, window_seconds=15 * 60)      # OTP SMS requests per IP
phone_otp_verify_limiter = _FailureLimiter(max_fails=10, window_seconds=15 * 60)    # wrong phone OTPs per IP


def _client_ip(request: Request) -> str:
    """
    X-Forwarded-For is a list; a client can write anything at the START of it, but the proxies in front of us
    (Render) add the real address at the END. TRUSTED_PROXY_HOPS = how many proxies are ours (Render: 1).
    """
    try:
        hops = max(0, int(os.getenv("TRUSTED_PROXY_HOPS", "1")))
    except ValueError:
        hops = 1
    fwd = [p.strip() for p in request.headers.get("x-forwarded-for", "").split(",") if p.strip()]
    if hops and fwd:
        return fwd[-hops] if len(fwd) >= hops else fwd[0]
    return request.client.host if request.client else "unknown"


# ─── Models ───────────────────────────────────────────────
class SignupRequest(BaseModel):
    email: str
    password: str
    display_name: str = ""
    phone: Optional[str] = None          # optional; NOT unique (two students may share a phone). Must have
                                          # just passed /auth/phone/verify-otp - checked server-side below.
    school_code: Optional[str] = None    # the school's join code; can also be entered later (PATCH /profile/school)


class SendPhoneOtpRequest(BaseModel):
    phone: str


class VerifyPhoneOtpRequest(BaseModel):
    phone: str
    otp: str


class SigninRequest(BaseModel):
    email: str
    password: str


class VerifyEmailRequest(BaseModel):
    email: str
    otp: str


class ResendRequest(BaseModel):
    email: str


class GoogleIdTokenRequest(BaseModel):
    id_token: str


class SchoolCodeRequest(BaseModel):
    code: str


# ─── Helpers ──────────────────────────────────────────────
# A fixed hash so that "no such email" takes as long as "wrong password" (does not reveal which emails exist)
_DUMMY_HASH = bcrypt.hashpw(b"not-a-real-password", bcrypt.gensalt()).decode()


def create_user_in_db(db, user_id, email, display_name, onboarded=False, password_hash=None, email_verified=False,
                      school_id=None, phone=None, phone_verified=False):
    cur = db.cursor()
    cur.execute(
        "INSERT INTO app_auth.users (id, email, password_hash, email_verified, email_verified_at) "
        "VALUES (%s, %s, %s, %s, CASE WHEN %s THEN now() END)",
        (user_id, email, password_hash, email_verified, email_verified),
    )
    cur.execute(
        "INSERT INTO public.profiles (id, display_name, onboarded, school_id, phone, phone_verified) "
        "VALUES (%s, %s, %s, %s, %s, %s)",
        (user_id, display_name, onboarded, school_id, phone, phone_verified),
    )
    cur.execute("INSERT INTO public.user_roles (user_id, role) VALUES (%s, 'user')", (user_id,))
    cur.execute("""
        INSERT INTO public.user_stats (user_id, xp, level, current_streak, longest_streak, weekly_xp, league)
        VALUES (%s, 0, 1, 0, 0, 0, 'bronze')
    """, (user_id,))
    cur.execute("""
        INSERT INTO public.user_entitlements (user_id, tier, exam_passes, ai_credits, streak_freezes)
        VALUES (%s, 'free', '{}', 0, 0)
    """, (user_id,))
    db.commit()
    cur.close()


def _login_response(db, user_id: str, email: str) -> dict:
    cur = db.cursor()
    cur.execute("SELECT display_name, onboarded, school_id FROM public.profiles WHERE id = %s", (user_id,))
    profile = cur.fetchone()
    cur.close()
    return {
        "access_token": create_token(str(user_id), email),
        "token_type": "bearer",
        "user": {
            "id": str(user_id), "email": email,
            "display_name": profile[0] if profile else "",
            "onboarded": bool(profile[1]) if profile else False,
            "school_id": str(profile[2]) if profile and profile[2] else None,
        },
    }


def _needs_verification(db, email: str) -> dict:
    """Sends a code (unless one was just sent) and tells the app to show the 'enter code' step."""
    issue_otp(db, email, "verify")
    return {"verification_required": True, "email": email}


# ─── School code check (public: the signup screen needs it before anybody is signed in) ───
# Only tells the school's NAME. Too many wrong codes from one address are blocked for a while (the code is the
# only thing that protects a school). The school's Admin Console key never leaves the server.
@router.post("/check-school-code")
def check_school_code(body: SchoolCodeRequest, request: Request, db=Depends(get_db)):
    key = f"code:{_client_ip(request)}"
    school_code_limiter.check(key)
    cur = db.cursor()
    try:
        try:
            school = school_from_code(cur, body.code)
        except HTTPException:
            school_code_limiter.fail(key)
            raise
    finally:
        cur.close()
    return {"school_name": school["name"]}


# ─── Phone verification (MSG91 SMS OTP) ───────────────────
# Collected at signup, shown on the profile - NEVER unique (two students can share a household phone;
# EMAIL is what must be unique). A phone must pass send-otp then verify-otp within the last 15 minutes
# (phone_otp.is_recently_verified) for /auth/signup to accept it - the app's own "verified" flag is not
# trusted by itself.
@router.post("/phone/send-otp")
def send_phone_otp(body: SendPhoneOtpRequest, request: Request, db=Depends(get_db)):
    phone_otp_send_limiter.check(f"phone-otp:{_client_ip(request)}")
    phone_otp.send_otp(db, body.phone)
    phone_otp_send_limiter.fail(f"phone-otp:{_client_ip(request)}")  # counts toward the per-IP cap either way
    return {"message": "A code has been sent to your phone."}


@router.post("/phone/verify-otp")
def verify_phone_otp(body: VerifyPhoneOtpRequest, request: Request, db=Depends(get_db)):
    key = f"phone-otp-verify:{_client_ip(request)}"
    phone_otp_verify_limiter.check(key)
    try:
        phone_otp.verify_otp(db, body.phone, body.otp)
    except HTTPException:
        phone_otp_verify_limiter.fail(key)
        raise
    return {"verified": True}


# ─── Signup ───────────────────────────────────────────────
@router.post("/signup")
def signup(body: SignupRequest, request: Request, db=Depends(get_db)):
    ip_key = f"signup:{_client_ip(request)}"
    signup_limiter.check(ip_key)
    email = norm_email(body.email)
    password = check_password(body.password)
    display_name = (body.display_name or "").strip()[:60] or email.split("@")[0]

    cur = db.cursor()
    cur.execute("SELECT 1 FROM app_auth.users WHERE lower(email) = %s", (email,))
    exists = cur.fetchone()
    school_id = None
    if body.school_code:
        code_key = f"code:{_client_ip(request)}"
        try:
            school_code_limiter.check(code_key)
        except HTTPException:
            cur.close()
            raise
        try:
            school_id = school_from_code(cur, body.school_code)["id"]   # 400 if the code is not valid
        except HTTPException:
            cur.close()
            school_code_limiter.fail(code_key)
            raise
    cur.close()
    if exists:
        raise HTTPException(status_code=400, detail="Email already registered")

    phone = None
    if body.phone:
        phone = phone_otp.normalize_phone(body.phone)
        if not phone_otp.is_recently_verified(db, phone):
            raise HTTPException(status_code=400, detail="Please verify your phone number first.")

    hashed = bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()
    user_id = str(uuid.uuid4())
    try:
        create_user_in_db(db, user_id, email, display_name, onboarded=False, password_hash=hashed,
                          email_verified=not _verification_required(), school_id=school_id,
                          phone=phone, phone_verified=phone is not None)
    except psycopg2.errors.UniqueViolation:
        db.rollback()
        raise HTTPException(status_code=400, detail="Email already registered")
    signup_limiter.fail(ip_key)

    if not _verification_required():
        return _login_response(db, user_id, email)
    return _needs_verification(db, email)


# ─── Signin ───────────────────────────────────────────────
@router.post("/signin")
def signin(body: SigninRequest, request: Request, db=Depends(get_db)):
    email = norm_email(body.email)
    email_key, ip_key = f"signin:{email}", f"signin-ip:{_client_ip(request)}"
    signin_limiter.check(email_key)
    ip_limiter.check(ip_key)

    cur = db.cursor()
    cur.execute("SELECT id, password_hash, email_verified FROM app_auth.users WHERE lower(email) = %s", (email,))
    row = cur.fetchone()
    cur.close()

    stored = row[1] if row and row[1] else _DUMMY_HASH
    try:
        ok = bcrypt.checkpw((body.password or "").encode()[:72], stored.encode())
    except ValueError:
        ok = False
    if not row or not row[1] or not ok:
        signin_limiter.fail(email_key)
        ip_limiter.fail(ip_key)
        raise HTTPException(status_code=400, detail="Invalid email or password")

    signin_limiter.reset(email_key)
    user_id, _, verified = row
    if _verification_required() and not verified:
        return _needs_verification(db, email)
    return _login_response(db, str(user_id), email)


# ─── Email verification ───────────────────────────────────
@router.post("/verify-email")
def verify_email(body: VerifyEmailRequest, db=Depends(get_db)):
    email = norm_email(body.email)
    key = f"verify:{email}"
    verify_limiter.check(key)

    cur = db.cursor()
    cur.execute("SELECT id FROM app_auth.users WHERE lower(email) = %s", (email,))
    row = cur.fetchone()
    cur.close()
    if not row:
        verify_limiter.fail(key)
        raise HTTPException(status_code=400, detail="Invalid or expired code. Please request a new one.")

    try:
        verify_otp(db, email, "verify", body.otp)
    except HTTPException:
        verify_limiter.fail(key)
        raise
    cur = db.cursor()
    cur.execute("UPDATE app_auth.users SET email_verified = true, email_verified_at = now() WHERE id = %s", (row[0],))
    db.commit()
    cur.close()
    verify_limiter.reset(key)
    return _login_response(db, str(row[0]), email)


@router.post("/resend-verification")
def resend_verification(body: ResendRequest, db=Depends(get_db)):
    email = norm_email(body.email)
    cur = db.cursor()
    cur.execute("SELECT email_verified FROM app_auth.users WHERE lower(email) = %s", (email,))
    row = cur.fetchone()
    cur.close()
    if row and not row[0]:
        issue_otp(db, email, "verify")  # does nothing if a code went out less than a minute ago
    # same answer whether or not the email exists
    return {"message": "If this email still needs verification, a new code has been sent."}


# ─── Google ───────────────────────────────────────────────
def _google_verify(token: str) -> dict:
    """
    Checks Google's ID token (signature, expiry, issuer, and that it was made for OUR app) and returns
    {email, verified_email, name, picture}. Split out so tests can replace it.
    """
    try:
        claims = google_id_token.verify_oauth2_token(token, google_requests.Request(), GOOGLE_CLIENT_ID)
    except TransportError as e:  # Google's public keys could not be downloaded
        log.error("Google token check failed (network): %s", e)
        raise HTTPException(status_code=502, detail="Could not reach Google. Please try again.")
    except (ValueError, GoogleAuthError):  # bad signature, expired, wrong app, wrong issuer ...
        raise HTTPException(status_code=400, detail="Google sign-in failed. Please try again.")
    except Exception as e:
        log.error("Google token check failed: %s", e)
        raise HTTPException(status_code=502, detail="Could not verify with Google. Please try again.")
    return {
        "email": claims.get("email"),
        "verified_email": claims.get("email_verified") is True,
        "name": claims.get("name"),
        "picture": claims.get("picture"),
    }


@router.post("/google/id-token")
def google_sign_in(body: GoogleIdTokenRequest, db=Depends(get_db)):
    if not GOOGLE_CLIENT_ID:
        raise HTTPException(status_code=500, detail="Google sign-in is not configured")
    user_info = _google_verify(body.id_token)

    email = (user_info.get("email") or "").strip().lower()
    if not email:
        raise HTTPException(status_code=400, detail="Google did not return an email address")
    if not user_info.get("verified_email", False):
        raise HTTPException(status_code=400, detail="Your Google email is not verified")
    display_name = user_info.get("name") or email.split("@")[0]
    avatar_url = user_info.get("picture")

    cur = db.cursor()
    cur.execute("SELECT id, email_verified FROM app_auth.users WHERE lower(email) = %s", (email,))
    row = cur.fetchone()
    if row:
        user_id = str(row[0])
        if not row[1]:
            # Google just proved this person owns the email. If somebody else had registered it with a
            # password before the owner did, that password must not survive.
            cur.execute(
                "UPDATE app_auth.users SET email_verified = true, email_verified_at = now(), password_hash = NULL WHERE id = %s",
                (user_id,))
            db.commit()
    else:
        cur.close()
        user_id = str(uuid.uuid4())
        try:
            # a Google student has no school yet: he chooses it with PATCH /profile/school (or in /profile/onboard)
            create_user_in_db(db, user_id, email, display_name, onboarded=False, email_verified=True)
        except psycopg2.errors.UniqueViolation:
            db.rollback()
            raise HTTPException(status_code=409, detail="Please try again.")
        cur = db.cursor()
        cur.execute("UPDATE public.profiles SET avatar_url = %s WHERE id = %s", (avatar_url, user_id))
        db.commit()
    cur.close()
    return _login_response(db, user_id, email)


# ─── Me ───────────────────────────────────────────────────
@router.get("/me")
def get_me(authorization: Optional[str] = Header(None), db=Depends(get_db)):
    payload = verify_token(_token_from_header(authorization))
    user_id = payload["sub"]
    cur = db.cursor()
    cur.execute("SELECT email FROM app_auth.users WHERE id = %s", (user_id,))
    u = cur.fetchone()
    if not u:  # account was deleted: the token must stop working
        cur.close()
        raise HTTPException(status_code=401, detail="Invalid token")
    cur.execute(
        "SELECT p.display_name, p.onboarded, p.target_exams, p.ui_mode, p.avatar_url, p.school_id, s.name "
        "FROM public.profiles p LEFT JOIN public.schools s ON s.id = p.school_id WHERE p.id = %s",
        (user_id,),
    )
    profile = cur.fetchone()
    cur.execute("SELECT role FROM public.user_roles WHERE user_id = %s", (user_id,))
    roles = [r[0] for r in cur.fetchall()]
    cur.close()

    return {
        "id": user_id, "email": u[0],
        "display_name": profile[0] if profile else "",
        "onboarded": profile[1] if profile else False,
        "target_exams": profile[2] if profile else [],
        "ui_mode": profile[3] if profile else "standard",
        "avatar_url": profile[4] if profile else None,
        "school_id": str(profile[5]) if profile and profile[5] else None,
        "school_name": profile[6] if profile else None,
        "roles": roles,
        "is_guest": False,
    }


# ─── Signout ──────────────────────────────────────────────
@router.post("/signout")
def signout():
    return {"message": "Signed out successfully"}