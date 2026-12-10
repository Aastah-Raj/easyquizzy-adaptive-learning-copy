"""
school_service.py - one app for many schools.

Every school has its OWN Admin Console API key. The keys are stored in the database, ENCRYPTED (Fernet);
the master secret is only in the server's environment:

    SCHOOL_KEY_SECRET   a Fernet key. Make one with:
                        python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
                        Keep it safe: without it the stored school keys can not be read, and if it changes
                        every school key has to be added again.

A student's school ALWAYS comes from the student's own profile (profiles.school_id), never from the request,
so a student can not ask for another school's questions.

HOW A STUDENT JOINS A SCHOOL: with the school's JOIN CODE (8 letters/digits, shown as ABCD-EFGH). The school
(teacher) gives it to its students. There is no public list of schools. See add_school.py (--list, --new-code).

NEW - a school is OPTIONAL. A student WITHOUT a school plays the Daily English quiz of the PUBLIC SCHOOL:
    PUBLIC_SCHOOL_NAME   (environment variable) the name of that school, for example  Delhi Public School
If it is not set (or no active school has that name) and there is exactly ONE active school, that school is used.
If there are several schools and PUBLIC_SCHOOL_NAME is not set, a student without a school gets
"Please choose your school first." (the app then shows the "add your school" card) and a warning goes to the log.
"""
import logging
import os
import secrets

from cryptography.fernet import Fernet, InvalidToken
from dotenv import load_dotenv
from fastapi import HTTPException

load_dotenv()
log = logging.getLogger("school")


# ─── Encryption of the school keys ────────────────────────
def _fernet() -> Fernet:
    secret = os.getenv("SCHOOL_KEY_SECRET", "")
    if not secret:
        raise RuntimeError("SCHOOL_KEY_SECRET is not set")
    return Fernet(secret.encode())


def encrypt_key(plain: str) -> str:
    return _fernet().encrypt(plain.encode()).decode()


def decrypt_key(token: str) -> str:
    return _fernet().decrypt(token.encode()).decode()


# ─── Join codes ───────────────────────────────────────────
_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"      # no 0 / O / 1 / I: they are easy to mix up
_CODE_LEN = 8


def generate_join_code() -> str:
    """A new random code, in the stored form (8 characters, no dash)."""
    return "".join(secrets.choice(_CODE_ALPHABET) for _ in range(_CODE_LEN))


def format_join_code(code: str) -> str:
    """How it is shown to people: ABCD-EFGH"""
    return f"{code[:4]}-{code[4:]}" if code and len(code) == _CODE_LEN else (code or "")


def normalize_join_code(raw) -> str:
    """What the student typed -> the stored form: capital letters and digits only (dashes / spaces are ignored)."""
    return "".join(ch for ch in str(raw or "").upper() if ch.isalnum())


def school_from_code(cur, code) -> dict:
    """
    The ACTIVE school with this join code: {"id", "name"}. Anything else (wrong, mistyped, switched-off school)
    is the same 400, so nobody can tell a switched-off school from a code that does not exist.
    Callers should count the failures (rate limit): the code is the only thing that protects a school.
    """
    norm = normalize_join_code(code)
    if len(norm) == _CODE_LEN:
        cur.execute("SELECT id, name FROM public.schools WHERE join_code = %s AND is_active", (norm,))
        row = cur.fetchone()
        if row:
            return {"id": str(row[0]), "name": row[1]}
    raise HTTPException(status_code=400, detail="That school code is not valid. Please check it with your school.")


# ─── The student's school (for every router that needs questions) ───
def load_school(db, user_id: str) -> dict:
    """
    The student's school: {"id", "name", "api_key"} (the key is decrypted, for server use only - never send it out).

    It also ends the read transaction and gives the connection back to the pool, because the callers go on to
    call the Admin Console next (which may take up to ~2 minutes when it is asleep). The next db.cursor() takes
    a fresh connection.
    Errors: 400 if the student has not chosen a school yet, 403 if the school is switched off.
    """
    cur = db.cursor()
    try:
        cur.execute(
            """
            SELECT p.school_id, s.name, s.api_key_enc, s.is_active
            FROM public.profiles p LEFT JOIN public.schools s ON s.id = p.school_id
            WHERE p.id = %s
            """,
            (user_id,),
        )
        row = cur.fetchone()
    finally:
        cur.close()
    db.commit()
    db.release()

    if not row or row[0] is None or row[2] is None:
        raise HTTPException(status_code=400, detail="Please choose your school first.")
    if not row[3]:
        raise HTTPException(status_code=403, detail="Your school is not active. Please contact your school.")
    try:
        api_key = decrypt_key(row[2])
    except (InvalidToken, RuntimeError, ValueError) as e:
        log.error("Could not read the key of school %s: %s", row[0], type(e).__name__)
        raise HTTPException(status_code=500, detail="School setup problem. Please contact support.")
    return {"id": str(row[0]), "name": row[1], "api_key": api_key}


# ─── The PUBLIC school: whose Daily English quiz a student WITHOUT a school plays ───
def _public_school_row(cur):
    """(id, name, api_key_enc) of the public school, or None. See the top of this file for how it is chosen."""
    name = (os.getenv("PUBLIC_SCHOOL_NAME") or "").strip()
    if name:
        cur.execute(
            "SELECT id, name, api_key_enc FROM public.schools WHERE lower(name) = lower(%s) AND is_active",
            (name,),
        )
        row = cur.fetchone()
        if row:
            return row
        log.warning("PUBLIC_SCHOOL_NAME is %r but no ACTIVE school has that name.", name)
    cur.execute("SELECT id, name, api_key_enc FROM public.schools WHERE is_active ORDER BY name LIMIT 2")
    rows = cur.fetchall()
    if len(rows) == 1:
        return rows[0]
    if len(rows) > 1:
        log.warning("Several schools exist and PUBLIC_SCHOOL_NAME is not set (or wrong): students without a school "
                    "get no quiz. Set PUBLIC_SCHOOL_NAME to the name of one school.")
    return None


def public_school_id(cur):
    """The id (text) of the public school, or None. Used to check that a student without a school plays ITS set."""
    row = _public_school_row(cur)
    return str(row[0]) if row else None


def load_public_school(db) -> dict:
    """
    Like load_school(), but for a student WITHOUT a school: {"id", "name", "api_key"} of the public school.
    Ends the read transaction and releases the connection, exactly like load_school().
    If there is no public school the answer is the same 400 as before ("Please choose your school first.").
    """
    cur = db.cursor()
    try:
        row = _public_school_row(cur)
    finally:
        cur.close()
    db.commit()
    db.release()

    if not row or row[2] is None:
        raise HTTPException(status_code=400, detail="Please choose your school first.")
    try:
        api_key = decrypt_key(row[2])
    except (InvalidToken, RuntimeError, ValueError) as e:
        log.error("Could not read the key of school %s: %s", row[0], type(e).__name__)
        raise HTTPException(status_code=500, detail="School setup problem. Please contact support.")
    return {"id": str(row[0]), "name": row[1], "api_key": api_key}


def admin_failure(e: Exception, school: dict = None) -> HTTPException:
    """
    Turns a failed Admin Console call into the right message for the student.
    A refused key (401/403: wrong, expired or missing a scope) is NOT "the service is waking up": it can not fix
    itself, so the student is told to contact support and the real reason is written to the log with the school's name.
    """
    status = getattr(getattr(e, "response", None), "status_code", None)
    if status in (401, 403):
        log.error("The Admin Console refused the key of school %r (HTTP %s). Check the key and its scopes.",
                  (school or {}).get("name"), status)
        return HTTPException(status_code=502, detail="Questions are not set up correctly for your school. Please contact support.")
    log.warning("Admin service call failed: %r", e)
    return HTTPException(status_code=503, detail="Questions service is waking up. Please try again in a minute.")