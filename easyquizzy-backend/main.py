import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from database import close_pool
from migrations import run_migrations, migrations_ok, migrations_warnings
from routers import auth, profile, stats, quiz, gk, battle, recommendations, password_reset, billing

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("main")


def _school_secret_ok() -> bool:
    """SCHOOL_KEY_SECRET must be a valid Fernet key, otherwise no school key can be read (every student gets an error)."""
    try:
        from school_service import decrypt_key, encrypt_key
        return decrypt_key(encrypt_key("check")) == "check"
    except Exception as e:  # noqa: BLE001
        log.error("SCHOOL_KEY_SECRET is missing or not a valid Fernet key (%s). School features will not work.", type(e).__name__)
        return False


@asynccontextmanager
async def lifespan(app: FastAPI):
    run_migrations()  # once at startup: new columns / tables (was: ALTER TABLE on every login)
    app.state.school_secret_ok = _school_secret_ok()
    yield
    close_pool()


# APP_ENV=production (set it on Render) switches the interactive API docs off.
_prod = os.getenv("APP_ENV", "").strip().lower() == "production"

app = FastAPI(
    title="EasyQuizzy API",
    version="1.0.0",
    lifespan=lifespan,
    docs_url=None if _prod else "/docs",
    redoc_url=None if _prod else "/redoc",
    openapi_url=None if _prod else "/openapi.json",
)

# The phone app does not need CORS at all. Only a website that calls this API from a browser does.
# ALLOWED_ORIGINS = comma separated list, e.g. http://localhost:8082 for the Expo browser preview.
# Leave it EMPTY on Render: then no website can call this API from a browser.
_origins = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "").split(",") if o.strip()]

# Development only: ANY port on localhost / 127.0.0.1 / a home-network address (192.168.x.x, 10.x.x.x) may call
# the API from a browser, so it does not matter which port Expo picks.
# In production (APP_ENV=production) this is switched off, so only ALLOWED_ORIGINS counts.
_dev_origin_regex = (
    None
    if _prod
    else r"^https?://(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3})(:\d+)?$"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins,
    allow_origin_regex=_dev_origin_regex,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"],
)
app.include_router(auth.router)
app.include_router(profile.router)
app.include_router(stats.router)
app.include_router(quiz.router)
app.include_router(gk.router)
app.include_router(battle.router)
app.include_router(recommendations.router)
app.include_router(password_reset.router)
app.include_router(billing.router)

@app.get("/")
def root():
    return {"status": "EasyQuizzy API running!"}


# Point Render's "Health Check Path" at /health. 503 = the database is not (fully) migrated, or the school key
# secret is wrong: the server is up but must not be treated as healthy. Details are only in the log (migrations_warnings).
@app.get("/health")
def health():
    if not migrations_ok() or not getattr(app.state, "school_secret_ok", False):
        raise HTTPException(status_code=503, detail="not ready")
    return {"status": "ok", "warnings": len(migrations_warnings())}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8091, reload=True)