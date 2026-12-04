"""
migrations.py - runs ONCE when the server starts (not on every login like the old ALTER TABLE did).

Everything here is safe to run again and again (IF NOT EXISTS). If it fails it is tried 3 times; if it still
fails the server starts anyway (so the log can be read), but migrations_ok() is False. Put migrations_ok() and
migrations_warnings() in your health check so Render does not treat a half-migrated server as healthy.

Schools: a `schools` table (one Admin Console API key per school, encrypted, plus the school's JOIN CODE), a
school_id on profiles / daily_gk_sets / match_rooms, and Daily GK unique per (school, day) instead of per day.
Also here (so no request ever has to run an ALTER TABLE and take a table lock): the questions_snapshot
columns of exam_attempts and match_rooms.
Also here: EVERY table of the public schema is closed to Supabase's public REST roles (anon / authenticated), and
tables created later are closed by default. The backend itself is not affected (it connects straight to Postgres
as the owner of the tables). Switch this off with LOCK_DOWN_PUBLIC_TABLES=false if it ever gets in your way.
"""
import logging
import os
import time

from database import acquire, release
from phone_otp import PHONE_OTP_STEPS
from school_billing import SCHOOL_BILLING_STEPS
from student_billing import STUDENT_BILLING_STEPS

log = logging.getLogger("migrations")

# The old Daily GK rule was UNIQUE (set_date). Its NAME can differ between databases (local vs Supabase), so
# it is looked up by what it covers (exactly the column set_date) instead of being guessed.
_DROP_OLD_GK_UNIQUE_CONSTRAINT = """
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.daily_gk_sets'::regclass
      AND c.contype = 'u'
      AND (SELECT array_agg(a.attname::text ORDER BY a.attname::text)
           FROM unnest(c.conkey) AS k(attnum)
           JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum) = ARRAY['set_date']::text[]
  LOOP
    EXECUTE format('ALTER TABLE public.daily_gk_sets DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$
"""

# Same thing for a plain UNIQUE INDEX on set_date alone (one that is not behind a constraint).
_DROP_OLD_GK_UNIQUE_INDEX = """
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT i.indexrelid::regclass::text AS idx
    FROM pg_index i
    WHERE i.indrelid = 'public.daily_gk_sets'::regclass
      AND i.indisunique AND NOT i.indisprimary
      AND i.indnatts = 1 AND i.indexprs IS NULL AND i.indpred IS NULL
      AND (SELECT a.attname FROM pg_attribute a WHERE a.attrelid = i.indrelid AND a.attnum = i.indkey[0]) = 'set_date'
      AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = i.indexrelid)
  LOOP
    EXECUTE format('DROP INDEX %s', r.idx);
  END LOOP;
END $$
"""

_STEPS = [
    "ALTER TABLE app_auth.users ADD COLUMN IF NOT EXISTS password_hash text",
    # existing users get FALSE: everyone who was already registered must verify their email once
    "ALTER TABLE app_auth.users ADD COLUMN IF NOT EXISTS email_verified boolean NOT NULL DEFAULT false",
    "ALTER TABLE app_auth.users ADD COLUMN IF NOT EXISTS email_verified_at timestamptz",
    """
    CREATE TABLE IF NOT EXISTS public.auth_otps (
        id          bigserial PRIMARY KEY,
        email       text        NOT NULL,
        purpose     text        NOT NULL,          -- 'verify' or 'reset'
        otp_hash    text        NOT NULL,          -- the code itself is never stored
        expires_at  timestamptz NOT NULL,
        attempts    int         NOT NULL DEFAULT 0,
        used        boolean     NOT NULL DEFAULT false,
        created_at  timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX IF NOT EXISTS auth_otps_lookup ON public.auth_otps (email, purpose, created_at DESC)",
    "DELETE FROM public.auth_otps WHERE created_at < now() - interval '2 days'",

    # ── Snapshot columns (used to be an ALTER TABLE inside quiz.py / battle.py on the first request) ──
    "ALTER TABLE public.exam_attempts ADD COLUMN IF NOT EXISTS questions_snapshot JSONB",
    "ALTER TABLE public.match_rooms ADD COLUMN IF NOT EXISTS questions_snapshot JSONB",

    # ── Schools: one app for many schools ─────────────────────────────────────────────
    """
    CREATE TABLE IF NOT EXISTS public.schools (
        id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
        name        text        NOT NULL,
        api_key_enc text        NOT NULL,          -- the school's Admin Console key, ENCRYPTED (see school_service.py)
        is_active   boolean     NOT NULL DEFAULT true,
        created_at  timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS schools_name_lower_uidx ON public.schools (lower(name))",
    # the code a student types to join the school (8 characters, capital letters and digits, no dash)
    "ALTER TABLE public.schools ADD COLUMN IF NOT EXISTS join_code text",
    "CREATE UNIQUE INDEX IF NOT EXISTS schools_join_code_uidx ON public.schools (join_code)",
    "ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id)",
    "ALTER TABLE public.daily_gk_sets ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id)",
    "ALTER TABLE public.match_rooms ADD COLUMN IF NOT EXISTS school_id uuid REFERENCES public.schools(id)",
    "CREATE INDEX IF NOT EXISTS profiles_school_idx ON public.profiles (school_id)",
    # Daily GK was ONE set per day for everybody. Now: one set per school per day.
    _DROP_OLD_GK_UNIQUE_CONSTRAINT,
    _DROP_OLD_GK_UNIQUE_INDEX,
    # "CREATE UNIQUE INDEX IF NOT EXISTS daily_gk_sets_school_date_uidx ON public.daily_gk_sets (school_id, set_date)",
# ]
    "CREATE UNIQUE INDEX IF NOT EXISTS daily_gk_sets_school_date_uidx ON public.daily_gk_sets (school_id, set_date)",
] + SCHOOL_BILLING_STEPS + STUDENT_BILLING_STEPS + PHONE_OTP_STEPS

# One email = one account, regardless of upper/lower case. If old data already has two accounts that
# differ only by case (Test@x.com / test@x.com) this index cannot be built; that is only logged.
_EMAIL_UNIQUE = "CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_uidx ON app_auth.users (lower(email))"

_STATUS = {"ok": False, "error": "migrations have not run yet", "warnings": []}


def migrations_ok() -> bool:
    """For the health check: False means the database is not (fully) migrated."""
    return _STATUS["ok"]


def migrations_error():
    return _STATUS["error"]


def migrations_warnings() -> list:
    """Things that did not stop the server but need a look (for the health check / the log)."""
    return list(_STATUS["warnings"])


def _q(name: str) -> str:
    """A safely quoted SQL identifier."""
    return '"' + name.replace('"', '""') + '"'


def _lock_down_tables(conn, warnings: list) -> None:
    """
    Closes EVERY table of the public schema to Supabase's public roles (anon / authenticated): no rights, and row level
    security on. Tables created later get no rights for them by default. Safe to run again and again; never fatal.
    A table is handled on its own (savepoint), so one table the database user does not own can not stop the others.
    """
    if os.getenv("LOCK_DOWN_PUBLIC_TABLES", "true").strip().lower() == "false":
        warnings.append("LOCK_DOWN_PUBLIC_TABLES=false: the public tables were NOT closed to Supabase's REST roles.")
        return
    cur = conn.cursor()
    try:
        cur.execute("SET LOCAL lock_timeout = '5s'")
        cur.execute("SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')")
        api_roles = [r[0] for r in cur.fetchall()]       # empty on a plain local Postgres: nothing to close there
        cur.execute(
            "SELECT c.relname, c.relrowsecurity, pg_get_userbyid(c.relowner) = current_user "
            "FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
            "WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') ORDER BY c.relname"
        )
        tables = cur.fetchall()

        not_closed = []
        for name, already, owner in tables:
            cur.execute("SAVEPOINT lockdown")
            try:
                for role in api_roles:
                    cur.execute("SELECT has_table_privilege(%s, %s, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')",
                                (role, f"public.{_q(name)}"))
                    if cur.fetchone()[0]:
                        cur.execute(f"REVOKE ALL ON TABLE public.{_q(name)} FROM {_q(role)}")
                if not already:
                    if not owner:
                        raise RuntimeError("the database user does not own this table")
                    cur.execute(f"ALTER TABLE public.{_q(name)} ENABLE ROW LEVEL SECURITY")
                cur.execute("RELEASE SAVEPOINT lockdown")
            except Exception as e:  # noqa: BLE001
                cur.execute("ROLLBACK TO SAVEPOINT lockdown")
                not_closed.append(f"{name} ({e})")

        for role in api_roles:      # tables made later: no rights for the public roles unless somebody grants them
            try:
                cur.execute("SAVEPOINT lockdown")
                cur.execute(f"ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM {_q(role)}")
                cur.execute("RELEASE SAVEPOINT lockdown")
            except Exception as e:  # noqa: BLE001
                cur.execute("ROLLBACK TO SAVEPOINT lockdown")
                warnings.append(f"Could not change the default rights for new tables ({role}): {e}")
        conn.commit()
        if not_closed:
            warnings.append("These public tables could NOT be fully closed: " + "; ".join(not_closed))
    except Exception as e:  # noqa: BLE001
        conn.rollback()
        warnings.append(f"Could not close the public tables (they may be open to the Supabase REST API): {e}")
    finally:
        cur.close()


def _seed_default_school(conn, warnings: list) -> None:
    """
    Runs only while the schools table is EMPTY (so only once): creates the Default School (name: DEFAULT_SCHOOL_NAME,
    default "Default School") with the key that was used until now (ADMIN_API_KEY, stored encrypted) and puts every
    existing student, Daily GK set and battle room into it, so nothing that already works stops working.
    Needs ADMIN_API_KEY and SCHOOL_KEY_SECRET in the environment; without them it only writes a warning.
    """
    cur = conn.cursor()
    try:
        cur.execute("SELECT pg_advisory_xact_lock(727001)")
        cur.execute("SELECT count(*) FROM public.schools")
        if cur.fetchone()[0] > 0:
            conn.commit()
            return
        admin_key = os.getenv("ADMIN_API_KEY", "")
        if not admin_key or not os.getenv("SCHOOL_KEY_SECRET"):
            conn.commit()
            warnings.append("No school exists yet and the Default School could not be created: set ADMIN_API_KEY and "
                            "SCHOOL_KEY_SECRET, or add a school with add_school.py. Until then every student gets "
                            "'Please choose your school first'.")
            return
        from school_service import encrypt_key, generate_join_code  # imported here: needs SCHOOL_KEY_SECRET only now
        cur.execute(
            "INSERT INTO public.schools (name, api_key_enc, join_code) VALUES (%s, %s, %s) RETURNING id",
            (os.getenv("DEFAULT_SCHOOL_NAME", "Default School").strip() or "Default School",
             encrypt_key(admin_key), generate_join_code()),
        )
        school_id = cur.fetchone()[0]
        for table in ("profiles", "daily_gk_sets", "match_rooms"):
            cur.execute(f"UPDATE public.{table} SET school_id = %s WHERE school_id IS NULL", (school_id,))
        conn.commit()
        log.info("Default School created and existing data moved into it. Its join code: python add_school.py --list")
    except Exception as e:  # noqa: BLE001
        conn.rollback()
        warnings.append(f"Could not create the Default School: {e}")
    finally:
        cur.close()


def _ensure_join_codes(conn, warnings: list) -> None:
    """Every school needs a join code (a school made before codes existed gets one here)."""
    cur = conn.cursor()
    try:
        cur.execute("SELECT id FROM public.schools WHERE join_code IS NULL")
        missing = [r[0] for r in cur.fetchall()]
        if missing:
            from school_service import generate_join_code
            for sid in missing:
                for _ in range(10):
                    code = generate_join_code()
                    cur.execute("SELECT 1 FROM public.schools WHERE join_code = %s", (code,))
                    if not cur.fetchone():
                        cur.execute("UPDATE public.schools SET join_code = %s WHERE id = %s", (code, sid))
                        break
        conn.commit()
    except Exception as e:  # noqa: BLE001
        conn.rollback()
        warnings.append(f"Could not give every school a join code: {e}")
    finally:
        cur.close()


def _run_once(warnings: list) -> None:
    conn = acquire()
    try:
        cur = conn.cursor()
        cur.execute("SELECT pg_advisory_xact_lock(727001)")  # two servers starting together: one waits
        cur.execute("SET LOCAL lock_timeout = '10s'")
        for sql in _STEPS:
            cur.execute(sql)
        conn.commit()
        try:
            cur.execute("SELECT pg_advisory_xact_lock(727001)")   # the lock above ended with the commit: take it again
            cur.execute("SET LOCAL lock_timeout = '10s'")
            cur.execute(_EMAIL_UNIQUE)
            conn.commit()
        except Exception as e:  # noqa: BLE001
            conn.rollback()
            warnings.append("Could not create the unique lower(email) index. Either two accounts differ only by "
                            f"upper/lower case, or the table was locked for too long: {e}")
        cur.close()
        _lock_down_tables(conn, warnings)
        _seed_default_school(conn, warnings)
        _ensure_join_codes(conn, warnings)
    except Exception:
        try:
            conn.rollback()
        except Exception:  # noqa: BLE001
            pass
        raise
    finally:
        release(conn)


def run_migrations() -> None:
    last = None
    for attempt in range(1, 4):
        warnings: list = []
        try:
            _run_once(warnings)
            _STATUS.update(ok=True, error=None, warnings=warnings)
            for w in warnings:
                log.warning("MIGRATION WARNING: %s", w)
            log.info("Migrations done%s.", f" ({len(warnings)} warning(s))" if warnings else "")
            return
        except Exception as e:  # noqa: BLE001
            last = e
            log.error("Migration attempt %s of 3 failed: %s", attempt, e)
            if attempt < 3:
                time.sleep(3 * attempt)
    _STATUS.update(ok=False, error=str(last), warnings=[])
    log.error("MIGRATION FAILED - login/signup/school features may not work until this is fixed: %s", last)