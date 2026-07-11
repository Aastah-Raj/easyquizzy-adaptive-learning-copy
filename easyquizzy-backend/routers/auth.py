from fastapi import APIRouter, HTTPException, Depends
from pydantic import BaseModel, EmailStr
from typing import Optional
import psycopg2
import bcrypt
import uuid
from datetime import datetime, timedelta
from jose import jwt
import os
import httpx
from database import get_db
from dotenv import load_dotenv

load_dotenv()

router = APIRouter(prefix="/auth", tags=["auth"])

SECRET_KEY = os.getenv("SECRET_KEY", "changeme")
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 60 * 24 * 7

GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID")
GOOGLE_CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET")
GOOGLE_REDIRECT_URI = os.getenv("GOOGLE_REDIRECT_URI", "http://localhost:8080/auth/callback")

# ─── JWT ──────────────────────────────────────────────────
def create_token(user_id: str, email: str, is_guest: bool = False):
    expire = datetime.utcnow() + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
    return jwt.encode({"sub": user_id, "email": email, "is_guest": is_guest, "exp": expire}, SECRET_KEY, algorithm=ALGORITHM)

def verify_token(token: str):
    try:
        return jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except:
        raise HTTPException(status_code=401, detail="Invalid token")

# ─── Models ───────────────────────────────────────────────
class SignupRequest(BaseModel):
    email: EmailStr
    password: str
    display_name: str = ""

class SigninRequest(BaseModel):
    email: EmailStr
    password: str

class GoogleCallbackRequest(BaseModel):
    code: str
    redirect_uri: Optional[str] = None

# ─── Helper ───────────────────────────────────────────────
def create_user_in_db(db, user_id, email, display_name, onboarded=False, password_hash=None):
    cur = db.cursor()
    cur.execute("ALTER TABLE app_auth.users ADD COLUMN IF NOT EXISTS password_hash text")
    cur.execute("INSERT INTO app_auth.users (id, email, password_hash) VALUES (%s, %s, %s)", (user_id, email, password_hash))
    cur.execute("INSERT INTO public.profiles (id, display_name, onboarded) VALUES (%s, %s, %s)", (user_id, display_name, onboarded))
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

# ─── Signup ───────────────────────────────────────────────
@router.post("/signup")
def signup(body: SignupRequest, db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("ALTER TABLE app_auth.users ADD COLUMN IF NOT EXISTS password_hash text")
    cur.execute("SELECT id FROM app_auth.users WHERE email = %s", (body.email,))
    if cur.fetchone():
        raise HTTPException(status_code=400, detail="Email already registered")
    cur.close()

    hashed = bcrypt.hashpw(body.password.encode(), bcrypt.gensalt()).decode()
    user_id = str(uuid.uuid4())
    display_name = body.display_name or body.email.split("@")[0]
    create_user_in_db(db, user_id, body.email, display_name, onboarded=False, password_hash=hashed)

    return {
        "access_token": create_token(user_id, body.email),
        "token_type": "bearer",
        "user": {"id": user_id, "email": body.email, "display_name": display_name, "onboarded": False}
    }

# ─── Signin ───────────────────────────────────────────────
@router.post("/signin")
def signin(body: SigninRequest, db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("ALTER TABLE app_auth.users ADD COLUMN IF NOT EXISTS password_hash text")
    cur.execute("SELECT id, password_hash FROM app_auth.users WHERE email = %s", (body.email,))
    row = cur.fetchone()
    if not row or not row[1] or not bcrypt.checkpw(body.password.encode(), row[1].encode()):
        raise HTTPException(status_code=400, detail="Invalid email or password")

    user_id = row[0]
    cur.execute("SELECT display_name, onboarded FROM public.profiles WHERE id = %s", (user_id,))
    profile = cur.fetchone()
    cur.close()

    return {
        "access_token": create_token(user_id, body.email),
        "token_type": "bearer",
        "user": {"id": user_id, "email": body.email, "display_name": profile[0] if profile else "", "onboarded": profile[1] if profile else False}
    }

# ─── Guest ────────────────────────────────────────────────
@router.post("/guest")
def guest_login(db=Depends(get_db)):
    user_id = str(uuid.uuid4())
    guest_email = f"guest_{user_id[:8]}@guest.local"
    display_name = f"Guest_{user_id[:6]}"
    create_user_in_db(db, user_id, guest_email, display_name, onboarded=True)

    return {
        "access_token": create_token(user_id, guest_email, is_guest=True),
        "token_type": "bearer",
        "user": {"id": user_id, "email": guest_email, "display_name": display_name, "onboarded": True, "is_guest": True}
    }

# ─── Google URL ───────────────────────────────────────────
@router.get("/google/url")
def google_auth_url():
    if not GOOGLE_CLIENT_ID:
        raise HTTPException(status_code=500, detail="Google OAuth not configured")
    url = (
        f"https://accounts.google.com/o/oauth2/v2/auth"
        f"?client_id={GOOGLE_CLIENT_ID}"
        f"&redirect_uri={GOOGLE_REDIRECT_URI}"
        f"&response_type=code&scope=openid email profile&access_type=offline"
    )
    return {"url": url}

# ─── Google Callback ──────────────────────────────────────
@router.post("/google/callback")
async def google_callback(body: GoogleCallbackRequest, db=Depends(get_db)):
    redirect_uri = body.redirect_uri or GOOGLE_REDIRECT_URI

    async with httpx.AsyncClient() as client:
        token_res = await client.post("https://oauth2.googleapis.com/token", data={
            "code": body.code, "client_id": GOOGLE_CLIENT_ID,
            "client_secret": GOOGLE_CLIENT_SECRET,
            "redirect_uri": redirect_uri, "grant_type": "authorization_code",
        })
        token_data = token_res.json()
        if "error" in token_data:
            raise HTTPException(status_code=400, detail=token_data["error"])

        user_info = (await client.get(
            "https://www.googleapis.com/oauth2/v2/userinfo",
            headers={"Authorization": f"Bearer {token_data['access_token']}"}
        )).json()

    email = user_info.get("email")
    display_name = user_info.get("name", email.split("@")[0])
    avatar_url = user_info.get("picture")

    cur = db.cursor()
    cur.execute("ALTER TABLE app_auth.users ADD COLUMN IF NOT EXISTS password_hash text")
    cur.execute("SELECT id FROM app_auth.users WHERE email = %s", (email,))
    row = cur.fetchone()
    cur.close()

    if row:
        user_id = row[0]
        is_new = False
    else:
        user_id = str(uuid.uuid4())
        create_user_in_db(db, user_id, email, display_name, onboarded=False)
        cur = db.cursor()
        cur.execute("UPDATE public.profiles SET avatar_url = %s WHERE id = %s", (avatar_url, user_id))
        db.commit()
        cur.close()
        is_new = True

    return {
        "access_token": create_token(user_id, email),
        "token_type": "bearer",
        "user": {"id": user_id, "email": email, "display_name": display_name, "onboarded": not is_new}
    }

# ─── Me ───────────────────────────────────────────────────
@router.get("/me")
def get_me(token: str, db=Depends(get_db)):
    payload = verify_token(token)
    user_id = payload["sub"]
    cur = db.cursor()
    cur.execute("SELECT display_name, onboarded, target_exams, ui_mode, avatar_url FROM public.profiles WHERE id = %s", (user_id,))
    profile = cur.fetchone()
    cur.execute("SELECT role FROM public.user_roles WHERE user_id = %s", (user_id,))
    roles = [r[0] for r in cur.fetchall()]
    cur.close()

    return {
        "id": user_id, "email": payload["email"],
        "display_name": profile[0] if profile else "",
        "onboarded": profile[1] if profile else False,
        "target_exams": profile[2] if profile else [],
        "ui_mode": profile[3] if profile else "standard",
        "avatar_url": profile[4] if profile else None,
        "roles": roles,
        "is_guest": payload.get("is_guest", False)
    }

# ─── Signout ──────────────────────────────────────────────
@router.post("/signout")
def signout():
    return {"message": "Signed out successfully"}