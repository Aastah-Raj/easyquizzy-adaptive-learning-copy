r"""
school_check.py - ONE-FILE check that the schools really stay apart (questions, Daily GK, battle, leaderboard, exams).

WHERE TO PUT IT:  in your backend folder, NEXT TO main.py   (the folder that has migrations.py, school_service.py, routers\)
HOW TO RUN:       python school_check.py          (see the two ways to get a database below)

It runs against YOUR current files (main.py, migrations.py, school_service.py, add_school.py, admin_api_client.py,
routers\*.py), so there is nothing to copy. It never touches your real database: it builds a throw-away database,
fills it with the OLD tables (a student and a Daily GK set that existed before schools), runs YOUR migrations on it,
and drops it again at the end.

Two ways to get a throw-away database:
  1) your own local Postgres (recommended). In the command window, before running:
         set TEST_PG_ADMIN_URI=postgresql://postgres:YOURPASSWORD@localhost:5432/postgres
     (a SUPERUSER of your local Postgres). Only a scratch database "school_test_tmp" and the roles appuser / anon /
     authenticated (if they do not exist yet) are created, and all of it is dropped again at the end.
  2) no variable: a temporary Postgres is started with pip install pgserver.

What is replaced during the check (your real files are NOT changed):
  database.py, progress.py, badges.py, timeutil.py  -> small stand-ins (your real ones need your real production tables)
  the Admin Console                                  -> a fake with one separate workspace per school key
  routers\password_reset.py, routers\billing.py      -> empty (they are not part of this check)
It does NOT test your real 04_app_exam_migration.sql (a tiny stand-in for exam_finalize_attempt() is used).
"""
import atexit
import contextlib
import datetime
import io
import os
import re
import runpy
import sys
import tempfile
import types
import uuid

import httpx
import psycopg2
from cryptography.fernet import Fernet
from psycopg2.extensions import make_dsn

APP = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, APP)
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")      # Windows consoles
except Exception:
    pass

# ── pre-flight: are these really the NEW (school) versions of the files? ──
MARKERS = [
    ("main.py", "migrations_ok"), ("migrations.py", "join_code"), ("school_service.py", "def school_from_code"),
    ("admin_api_client.py", "ALLOW_ADMIN_KEY_FALLBACK"), ("add_school.py", "--deactivate"),
    ("routers/auth.py", "school_code_user_limiter"), ("routers/profile.py", "school_code_user_limiter"),
    ("routers/quiz.py", "admin_failure"), ("routers/exam.py", "_closing_time"), ("routers/gk.py", "load_school"),
    ("routers/battle.py", "school_id"), ("routers/stats.py", "school_id"),
]
problems = []
for rel, marker in MARKERS:
    try:
        with open(os.path.join(APP, *rel.split("/")), encoding="utf-8") as fh:
            ok = marker in fh.read()
    except OSError:
        problems.append(f"{rel}: file not found (run this file from the backend folder, next to main.py)")
        continue
    if not ok:
        problems.append(f"{rel}: this is the OLD version (it does not contain '{marker}'). Copy the new file first.")
if problems:
    print("Not ready - fix these first:")
    for p_ in problems:
        print("  -", p_)
    sys.exit(2)
print("pre-flight: all files are the new school versions")

# ── the throw-away database ──
SCRATCH_DB = "school_test_tmp"
ADMIN_URI = os.environ.get("TEST_PG_ADMIN_URI", "").strip()
CREATED_ROLES = []
root = rc = None
if ADMIN_URI:
    root = psycopg2.connect(ADMIN_URI); root.autocommit = True
    rc = root.cursor()
    rc.execute(f"DROP DATABASE IF EXISTS {SCRATCH_DB}")
    rc.execute(f"CREATE DATABASE {SCRATCH_DB}")
    SUPER = make_dsn(ADMIN_URI, dbname=SCRATCH_DB)
    DBNAME = SCRATCH_DB
else:
    try:
        import pgserver
    except ImportError:
        print("No database to test against. Either set TEST_PG_ADMIN_URI (see the top of this file) or run: pip install pgserver")
        sys.exit(2)
    _d = tempfile.mkdtemp(prefix="pgtest")
    _srv = pgserver.get_server(_d, cleanup_mode="stop")
    SUPER = _srv.get_uri()
    DBNAME = "postgres"

su = psycopg2.connect(SUPER); su.autocommit = True
sc = su.cursor()
try:
    sc.execute("DROP ROLE IF EXISTS appuser")                  # a leftover of an earlier crashed run
except Exception:
    pass
# the backend connects as a NON-superuser table owner (like on Supabase)
sc.execute("CREATE ROLE appuser LOGIN NOSUPERUSER PASSWORD 'apptest'")
CREATED_ROLES.append("appuser")
for _role in ("anon", "authenticated"):                         # Supabase's public REST roles
    sc.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (_role,))
    if not sc.fetchone():
        sc.execute(f"CREATE ROLE {_role} NOLOGIN"); CREATED_ROLES.append(_role)
APPURI = make_dsn(SUPER, user="appuser", password="apptest")
sc.execute("ALTER SCHEMA public OWNER TO appuser")
sc.execute("CREATE SCHEMA app_auth AUTHORIZATION appuser")
sc.execute(f"GRANT ALL ON DATABASE {DBNAME} TO appuser")


def _cleanup():
    try:
        su.close()
        if rc is not None:
            try:
                rc.execute(f"DROP DATABASE IF EXISTS {SCRATCH_DB} WITH (FORCE)")
            except Exception:
                rc.execute(f"DROP DATABASE IF EXISTS {SCRATCH_DB}")
            for role in CREATED_ROLES:
                rc.execute(f"DROP ROLE IF EXISTS {role}")
            root.close()
            print("cleanup: scratch database and test roles dropped")
    except Exception as e:  # noqa: BLE001
        print("cleanup note:", e)


atexit.register(_cleanup)

BASE = """
CREATE TABLE app_auth.users (id uuid PRIMARY KEY, email text);
CREATE TABLE public.profiles (id uuid PRIMARY KEY, display_name text, onboarded boolean DEFAULT false,
   target_exams text[], ui_mode text DEFAULT 'standard', avatar_url text);
CREATE TABLE public.user_roles (user_id uuid, role text);
CREATE TABLE public.user_stats (user_id uuid PRIMARY KEY, xp int DEFAULT 0, level int DEFAULT 1, current_streak int DEFAULT 0,
   longest_streak int DEFAULT 0, weekly_xp int DEFAULT 0, league text DEFAULT 'bronze', last_active_date date);
CREATE TABLE public.user_entitlements (user_id uuid PRIMARY KEY, tier text, exam_passes text[], ai_credits int,
   streak_freezes int, premium_until timestamptz);
CREATE TABLE public.daily_gk_sets (id uuid PRIMARY KEY, set_date date, question_ids uuid[], brief text, categories text[],
   CONSTRAINT daily_gk_sets_set_date_key UNIQUE (set_date));
CREATE TABLE public.gk_questions (id uuid PRIMARY KEY, question text, options jsonb, correct_index int, explanation text, category text);
CREATE TABLE public.gk_attempts (id uuid PRIMARY KEY, user_id uuid, set_id uuid, score int, total int, answers jsonb,
   completed_at timestamptz DEFAULT now());
CREATE TABLE public.match_rooms (id uuid PRIMARY KEY, host_id uuid, opponent_id uuid, status text, topic text, difficulty int,
   num_questions int, question_ids uuid[], host_score int, opponent_score int, host_answers jsonb, opponent_answers jsonb,
   current_idx int, winner_id uuid, created_at timestamptz DEFAULT now());
CREATE TABLE public.exam_attempts (id uuid PRIMARY KEY, user_id uuid, exam_type text, topic text, num_questions int,
   duration_seconds int, status text, started_at timestamptz, expires_at timestamptz, questions_snapshot jsonb,
   assessment_id uuid, assessment_snapshot jsonb, review_available_at timestamptz, seed text, score int, total int,
   accuracy numeric, theta numeric, avg_time_ms int, submitted_at timestamptz, marks numeric, max_marks numeric,
   correct_count int, wrong_count int, unattempted_count int, voided_at timestamptz, void_reason text, updated_at timestamptz);
CREATE TABLE public.responses (id uuid PRIMARY KEY, attempt_id uuid, user_id uuid, question_id uuid, selected_index int,
   is_correct boolean, time_ms int, difficulty int, marked_for_review boolean DEFAULT false, updated_at timestamptz,
   UNIQUE (attempt_id, question_id));
CREATE TABLE public.user_skill_profile (user_id uuid PRIMARY KEY, theta numeric, attempts int, accuracy numeric);
CREATE FUNCTION public.exam_finalize_attempt(p_id uuid, p_status text) RETURNS void LANGUAGE sql AS $$
  UPDATE public.exam_attempts SET status = p_status, submitted_at = now(), total = num_questions, correct_count = num_questions,
     wrong_count = 0, unattempted_count = 0, marks = num_questions, max_marks = num_questions, accuracy = 1 WHERE id = p_id $$;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated;   -- like Supabase's default
-- data that existed BEFORE schools
INSERT INTO app_auth.users VALUES ('11111111-1111-1111-1111-111111111111', 'legacy@x.com');
INSERT INTO public.profiles (id, display_name) VALUES ('11111111-1111-1111-1111-111111111111', 'Legacy');
INSERT INTO public.user_stats (user_id) VALUES ('11111111-1111-1111-1111-111111111111');
INSERT INTO public.daily_gk_sets (id, set_date, question_ids, categories) VALUES (gen_random_uuid(), '2020-01-01', '{}', '{}');
"""
ap = psycopg2.connect(APPURI); ap.autocommit = True
ap.cursor().execute(BASE)
ap.close()

os.environ.update(
    DATABASE_URI=APPURI, SECRET_KEY="x" * 40, SCHOOL_KEY_SECRET=Fernet.generate_key().decode(),
    ADMIN_API_KEY="key-default", ADMIN_API_BASE_URL="http://admin.test", EMAIL_VERIFICATION_REQUIRED="false",
    APP_ENV="production", ALLOWED_ORIGINS="", ALLOW_ADMIN_KEY_FALLBACK="false", LOCK_DOWN_PUBLIC_TABLES="true",
    TRUSTED_PROXY_HOPS="1", SIGNUPS_PER_IP_PER_HOUR="300", SCHOOL_CODE_TRIES_PER_IP="100", DEFAULT_SCHOOL_NAME="Default School",
)   # set BEFORE your .env is read, so your own .env values can not change this check

FAILS = []
def check(name, cond, extra=""):
    print(("PASS  " if cond else "FAIL  ") + name + (f"   -> {extra}" if (not cond and extra != "") else ""))
    if not cond:
        FAILS.append(name)

def q(sql, params=()):
    c = psycopg2.connect(APPURI); c.autocommit = True
    cur = c.cursor(); cur.execute(sql, params)
    rows = cur.fetchall() if cur.description else None
    c.close(); return rows

def school_cli(*args):
    """Runs YOUR add_school.py inside this process (so it uses the same throw-away database)."""
    buf, old = io.StringIO(), sys.argv
    sys.argv = ["add_school.py", *args, "--yes"]
    try:
        with contextlib.redirect_stdout(buf):
            try:
                runpy.run_path(os.path.join(APP, "add_school.py"), run_name="__main__")
            except SystemExit:
                pass
    finally:
        sys.argv = old
    return buf.getvalue()


# ───────────────────────── the Admin Console, faked, one workspace per key ─────────────────────────
def status_error(code):
    return httpx.HTTPStatusError(str(code), request=httpx.Request("GET", "http://x"), response=httpx.Response(code, json={"detail": "x"}))
def uid5(*p): return str(uuid.uuid5(uuid.NAMESPACE_URL, "|".join(map(str, p))))
def raw_q(key, subj, i, pos=None):
    r = {"id": uid5(key, subj, i), "stem": f"[{key}] {subj} question {i}", "difficulty": 3, "explanation": "because",
         "subject": subj, "subject_code": subj, "chapter": None, "grades": [], "qtype": "single",
         "options": [{"content": "right", "is_correct": True}] + [{"content": f"wrong{k}", "is_correct": False} for k in range(3)]}
    if pos: r["position"] = pos
    return r
def exam_dict(name, closes):
    return {"id": uid5("exam", name), "name": name, "description": None, "question_count": 3, "duration_minutes": 10,
            "marking_correct": 1, "marking_incorrect": 0, "marking_unattempted": 0, "negative_marking": False,
            "randomize_questions": False, "randomize_options": False, "allow_review": True, "show_correct_after": True,
            "opens_at": None, "closes_at": closes, "state": "open", "server_time": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "paper_hash": "h", "ready": True, "session": {}}
UNL = exam_dict("A-unlimited", None); UNL["session"] = {"max_attempts": 0}
EXAMS = {"key-A": [exam_dict("A-open-noclose", None), exam_dict("A-closed-2020", "2020-01-01T00:00:00+00:00"), UNL],
         "key-B": [exam_dict("B-exam", None)], "key-default": []}
CLOSES_OVERRIDE = {}
CALLS = {"assessment": 0}

def f_questions(topic=None, difficulty=None, limit=10, subject=None, grade=None, chapter=None, qtype=None, seed=None, api_key=None):
    if api_key == "key-bad": raise status_error(401)
    return [raw_q(api_key, subject or topic or "GEN", i) for i in range(limit)]
def f_catalog(force=False, api_key=None):
    if api_key == "key-bad": raise status_error(401)
    return {"subjects": [f"{api_key}-SUBJ"], "grades": [], "chapters": []}
def f_assessments(force=False, api_key=None):
    if api_key == "key-bad": raise status_error(401)
    return EXAMS.get(api_key, [])
def f_assessment(aid, api_key=None):
    CALLS["assessment"] += 1
    for e in EXAMS.get(api_key, []):
        if e["id"] == aid:
            e = dict(e)
            if aid in CLOSES_OVERRIDE: e["closes_at"] = CLOSES_OVERRIDE[aid]
            return e
    raise status_error(404)
def f_paper(aid, paper_hash=None, api_key=None):
    if not any(e["id"] == aid for e in EXAMS.get(api_key, [])): raise status_error(404)
    return {"assessment": {"paper_hash": "h"}, "questions": [raw_q(api_key, aid[:6], i, pos=i + 1) for i in range(3)], "total": 3}

# ───────────────────────── stand-ins for the parts that need your real production database ─────────────────────────
from fastapi import APIRouter

_DSN = APPURI


def _acquire():
    return psycopg2.connect(_DSN)


def _release(conn):
    try:
        conn.rollback()
    except Exception:
        pass
    conn.close()


class _LazyConn:
    def __init__(self):
        self._c = None

    def _conn(self):
        if self._c is None:
            self._c = _acquire()
        return self._c

    def cursor(self, *a, **k):
        return self._conn().cursor(*a, **k)

    def commit(self):
        if self._c:
            self._c.commit()

    def rollback(self):
        if self._c:
            self._c.rollback()

    def release(self):
        if self._c:
            _release(self._c)
            self._c = None

    @property
    def connection(self):
        return self._conn()


def _get_db():
    db = _LazyConn()
    try:
        yield db
    finally:
        db.release()


def _module(name, **attrs):
    m = types.ModuleType(name)
    for k, v in attrs.items():
        setattr(m, k, v)
    sys.modules[name] = m
    return m


def _award_xp(cur, user_id, xp):
    cur.execute("UPDATE public.user_stats SET xp = xp + %s WHERE user_id = %s", (xp, user_id))
    return {"new_badges": []}


_module("database", acquire=_acquire, release=_release, get_db=_get_db, close_pool=lambda: None)
_module("progress", award_xp=_award_xp)
_module("badges", safe_check_and_award_badges=lambda cur, user_id: [])
_module("timeutil", today_ist=datetime.date.today)
import routers  # noqa: E402  (your package)
for _name in ("password_reset", "billing"):
    setattr(routers, _name, _module(f"routers.{_name}", router=APIRouter()))

from fastapi.testclient import TestClient
import main
from routers import gk, battle, quiz, exam, auth
for mod in (gk, battle, quiz): mod.fetch_questions = f_questions
quiz.fetch_catalog = f_catalog
exam.fetch_assessments, exam.fetch_assessment, exam.fetch_assessment_paper = f_assessments, f_assessment, f_paper

CODE_RE = re.compile(r"(?:JOIN CODE for its students: |join code for '[^']+': )([A-Z0-9]{4}-[A-Z0-9]{4})")   # NOT any xxxx-xxxx: a UUID can look like one

with TestClient(main.app, raise_server_exceptions=False) as c:
    # ═════════════ MIGRATIONS (real SQL) ═════════════
    from migrations import migrations_ok, migrations_warnings, run_migrations
    print("--- migrations")
    check("migrations ran OK", migrations_ok())
    print("      warnings:", migrations_warnings())
    check("old UNIQUE(set_date) rule is gone", q("SELECT count(*) FROM pg_constraint WHERE conname='daily_gk_sets_set_date_key'")[0][0] == 0)
    check("new unique (school_id, set_date) exists", q("SELECT count(*) FROM pg_indexes WHERE indexname='daily_gk_sets_school_date_uidx'")[0][0] == 1)
    row = q("SELECT id, name, join_code FROM public.schools")
    check("Default School created with a join code", len(row) == 1 and row[0][1] == "Default School" and len(row[0][2] or "") == 8, row)
    default_id = row[0][0]
    check("legacy student + set moved into Default School",
          q("SELECT school_id FROM public.profiles WHERE display_name='Legacy'")[0][0] == default_id
          and q("SELECT count(*) FROM public.daily_gk_sets WHERE school_id IS NULL")[0][0] == 0)
    check("EVERY public table has row level security", q("SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND NOT c.relrowsecurity")[0][0] == 0)
    anon = psycopg2.connect(SUPER); anon.autocommit = True; ac = anon.cursor(); ac.execute("SET ROLE anon")
    try:
        ac.execute("SELECT * FROM public.profiles"); denied = False
    except psycopg2.errors.InsufficientPrivilege:
        denied = True
    check("anon (Supabase public key) can NOT read profiles", denied)
    anon.close()
    q("CREATE TABLE public.later_table (id int)")
    check("a table created LATER gets no rights for anon", q("SELECT has_table_privilege('anon','public.later_table','SELECT')")[0][0] is False)
    before = q("SELECT count(*) FROM public.schools")[0][0]
    run_migrations()
    check("running migrations again is safe", migrations_ok() and q("SELECT count(*) FROM public.schools")[0][0] == before)

    # ═════════════ main.py ═════════════
    print("--- main.py")
    r = c.get("/health"); check("/health ok", r.status_code == 200 and r.json()["status"] == "ok", r.text)
    check("/docs is off in production", c.get("/docs").status_code == 404)
    r = c.get("/", headers={"Origin": "https://evil.example"})
    check("CORS: no website allowed by default", "access-control-allow-origin" not in r.headers)

    # ═════════════ add_school.py ═════════════
    print("--- add_school.py")
    out = school_cli("Sunrise School", "key-A", "--skip-check"); codeA = CODE_RE.search(out); check("add Sunrise", bool(codeA), out)
    out = school_cli("Apex Coaching", "key-B", "--skip-check"); codeB = CODE_RE.search(out); check("add Apex", bool(codeB), out)
    out = school_cli("Broken Key School", "key-bad", "--skip-check"); codeC = CODE_RE.search(out); check("add school with a refused key", bool(codeC), out)
    codeA, codeB, codeC = codeA.group(1), codeB.group(1), codeC.group(1)
    out = school_cli("--list"); check("--list shows codes, never keys", codeA in out and "key-A" not in out and "eql" not in out, out)
    stored = q("SELECT api_key_enc FROM public.schools WHERE name='Sunrise School'")[0][0]
    check("key is stored ENCRYPTED", "key-A" not in stored and stored.startswith("gAAAA"))

    # ═════════════ signup with a school code ═════════════
    print("--- school code / signup")
    r = c.post("/auth/check-school-code", json={"code": codeA.lower()}); check("check code (lowercase) -> school name", r.status_code == 200 and r.json()["school_name"] == "Sunrise School", r.text)
    r = c.post("/auth/check-school-code", json={"code": codeA.replace("-", " ")}); check("check code (with a space) works", r.status_code == 200, r.text)
    r = c.post("/auth/check-school-code", json={"code": "ZZZZ-ZZZZ"}); check("wrong code -> 400", r.status_code == 400, r.text)
    check("public school LIST is gone", c.get("/auth/schools").status_code in (404, 405))
    def signup(email, code=None):
        r = c.post("/auth/signup", json={"email": email, "password": "password123", "display_name": email.split("@")[0], "school_code": code})
        assert r.status_code == 200, (email, r.status_code, r.text)
        return {"Authorization": "Bearer " + r.json()["access_token"]}
    H = {n: signup(f"{n}@x.com", code) for n, code in
         [("sa1", codeA), ("sa2", codeA), ("sb1", codeB), ("sc1", codeC), ("ns1", None), ("ns2", None), ("ns3", None)]}
    r = c.post("/auth/signup", json={"email": "bad@x.com", "password": "password123", "school_code": "NOPE-NOPE"})
    check("signup with a wrong code is refused (no account made)", r.status_code == 400 and q("SELECT count(*) FROM app_auth.users WHERE email='bad@x.com'")[0][0] == 0, r.text)
    check("student of Sunrise is in Sunrise", q("SELECT s.name FROM public.profiles p JOIN public.schools s ON s.id=p.school_id JOIN app_auth.users u ON u.id=p.id WHERE u.email='sa1@x.com'")[0][0] == "Sunrise School")
    me = c.get("/auth/me", headers=H["sa1"]).json(); check("/auth/me shows the school", me.get("school_name") == "Sunrise School", me)

    # ═════════════ practice quiz + catalog ═════════════
    print("--- practice quiz")
    ra = c.post("/quiz/start", headers=H["sa1"], json={"exam_type": "general", "subject": "HISTORY", "num_questions": 3})
    rb = c.post("/quiz/start", headers=H["sb1"], json={"exam_type": "general", "subject": "HISTORY", "num_questions": 3})
    check("Sunrise student gets Sunrise questions", ra.status_code == 200 and all("[key-A]" in x["question"] for x in ra.json()["questions"]), ra.text[:200])
    check("Apex student gets Apex questions", rb.status_code == 200 and all("[key-B]" in x["question"] for x in rb.json()["questions"]), rb.text[:200])
    check("catalog is per school", c.get("/quiz/catalog", headers=H["sa1"]).json()["subjects"] == ["key-A-SUBJ"] and c.get("/quiz/catalog", headers=H["sb1"]).json()["subjects"] == ["key-B-SUBJ"])
    for et, ok in [("Practice/Test (1)", True), ("assessment", False), ("x" * 31, False)]:
        r = c.post("/quiz/start", headers=H["sa1"], json={"exam_type": et, "subject": "HISTORY", "num_questions": 1})
        check(f"exam_type {et[:20]!r} -> {'ok' if ok else '400'}", (r.status_code == 200) == ok, r.text[:100])
    check("topic of 61 characters -> 400", c.post("/quiz/start", headers=H["sa1"], json={"exam_type": "general", "topic": "t" * 61}).status_code == 400)
    check("student with NO school -> 400 'choose your school'", (lambda r: r.status_code == 400 and "choose your school" in r.text)(c.post("/quiz/start", headers=H["ns1"], json={"exam_type": "general"})))
    r = c.post("/quiz/start", headers=H["sc1"], json={"exam_type": "general", "subject": "H", "num_questions": 1})
    check("refused school key -> 502 'not set up correctly' (not 'waking up')", r.status_code == 502 and "not set up correctly" in r.text, r.text)

    # ═════════════ Daily GK ═════════════
    print("--- daily GK")
    ga1 = c.get("/gk/today", headers=H["sa1"]).json(); ga2 = c.get("/gk/today", headers=H["sa2"]).json(); gb1 = c.get("/gk/today", headers=H["sb1"]).json()
    check("two students of one school share ONE set", ga1["set"]["id"] == ga2["set"]["id"])
    check("each school has its OWN set", ga1["set"]["id"] != gb1["set"]["id"])
    check("Sunrise set holds only Sunrise questions", all("[key-A]" in x["question"] for x in ga1["questions"]) and len(ga1["questions"]) == 10)
    check("Apex set holds only Apex questions", all("[key-B]" in x["question"] for x in gb1["questions"]))
    check("DB: 3 sets today (Default has none today, A, B)", q("SELECT count(*) FROM public.daily_gk_sets WHERE set_date = current_date AND school_id IS NOT NULL")[0][0] == 2)
    try:
        q("INSERT INTO public.daily_gk_sets (id, set_date, school_id) SELECT gen_random_uuid(), set_date, school_id FROM public.daily_gk_sets WHERE set_date=current_date LIMIT 1"); dup = False
    except psycopg2.errors.UniqueViolation:
        dup = True
    check("DB refuses a 2nd set for the same school + day", dup)
    r = c.post("/gk/submit", headers=H["sb1"], json={"set_id": ga1["set"]["id"], "answers": []})
    check("Apex student can NOT submit Sunrise's set (404)", r.status_code == 404, r.text)
    r = c.post("/gk/submit", headers=H["sa1"], json={"set_id": ga1["set"]["id"], "answers": []}); check("own school's set can be submitted", r.status_code == 200, r.text[:150])
    check("no school -> 400", c.get("/gk/today", headers=H["ns1"]).status_code == 400)
    r = c.get("/gk/today", headers=H["sc1"]); check("refused key -> 502", r.status_code == 502, r.text)

    # ═════════════ Battle ═════════════
    print("--- battle")
    body = {"topic": "General", "difficulty": 0, "num_questions": 5}
    ja1 = c.post("/battle/join", headers=H["sa1"], json=body).json()
    jb1 = c.post("/battle/join", headers=H["sb1"], json=body).json()
    ja2 = c.post("/battle/join", headers=H["sa2"], json=body).json()
    check("first Sunrise player opens a room", ja1.get("role") == "host", ja1)
    check("Apex player does NOT join Sunrise's room (opens his own)", jb1.get("role") == "host" and jb1["room_id"] != ja1["room_id"], jb1)
    check("2nd Sunrise player joins the Sunrise room", ja2.get("role") == "opponent" and ja2["room_id"] == ja1["room_id"], ja2)
    check("rooms carry their school", q("SELECT count(DISTINCT school_id) FROM public.match_rooms WHERE school_id IS NOT NULL")[0][0] == 2)
    check("no school -> 400", c.post("/battle/join", headers=H["ns1"], json=body).status_code == 400)

    # ═════════════ Leaderboard ═════════════
    print("--- leaderboard")
    for n, xp in [("sa1", 50), ("sa2", 40), ("sb1", 99), ("ns1", 70)]:
        q("UPDATE public.user_stats SET xp=%s WHERE user_id=(SELECT id FROM app_auth.users WHERE email=%s)", (xp, f"{n}@x.com"))
    la = [x["display_name"] for x in c.get("/stats/leaderboard", headers=H["sa1"]).json()]
    lb = [x["display_name"] for x in c.get("/stats/leaderboard", headers=H["sb1"]).json()]
    check("Sunrise leaderboard = Sunrise only", la == ["sa1", "sa2"], la)
    check("Apex leaderboard = Apex only", lb == ["sb1"], lb)
    r = c.get("/stats/leaderboard", headers=H["ns1"]); check("no school -> empty list", r.status_code == 200 and r.json() == [], r.text)

    # ═════════════ Exams ═════════════
    print("--- exams")
    names = lambda h: sorted(x["name"] for x in c.get("/quiz/exam/available", headers=h).json())
    check("Sunrise sees only Sunrise exams", names(H["sa1"]) == ["A-closed-2020", "A-open-noclose", "A-unlimited"], names(H["sa1"]))
    check("Apex sees only Apex exams", names(H["sb1"]) == ["B-exam"], names(H["sb1"]))
    exA_open, exA_closed, exB = EXAMS["key-A"][0]["id"], EXAMS["key-A"][1]["id"], EXAMS["key-B"][0]["id"]
    r = c.post("/quiz/exam/start", headers=H["sb1"], json={"assessment_id": exA_open}); check("Apex student starting a Sunrise exam -> 404", r.status_code == 404, r.text)
    r = c.get("/quiz/exam/available", headers=H["ns1"]); check("no school -> 400", r.status_code == 400, r.text)
    r = c.get("/quiz/exam/available", headers=H["sc1"]); check("refused key -> 502", r.status_code == 502, r.text)
    # exam WITHOUT a closing time
    st = c.post("/quiz/exam/start", headers=H["sa1"], json={"assessment_id": exA_open}); check("Sunrise student starts own exam", st.status_code == 200, st.text[:200])
    att1 = st.json()["attempt"]["id"]
    sub = c.post(f"/quiz/exam/attempts/{att1}/submit", headers=H["sa1"], json={"answers": []}).json()
    check("result screen: review NOT available (no closing time)", sub["review"]["available"] is False, sub.get("review"))
    r = c.get(f"/quiz/exam/attempts/{att1}/review", headers=H["sa1"]); check("/review agrees: closed (403)", r.status_code == 403 and "not available yet" in r.text, r.text)
    # exam WITH a closing time in the past
    att2 = c.post("/quiz/exam/start", headers=H["sa1"], json={"assessment_id": exA_closed}).json()["attempt"]["id"]
    sub2 = c.post(f"/quiz/exam/attempts/{att2}/submit", headers=H["sa1"], json={"answers": []}).json()
    check("result screen: review available (closing time passed)", sub2["review"]["available"] is True, sub2.get("review"))
    CALLS["assessment"] = 0; exam._closes_cache.clear()
    r = c.get(f"/quiz/exam/attempts/{att2}/review", headers=H["sa1"]); check("/review agrees: open (200)", r.status_code == 200, r.text[:200])
    for _ in range(3): c.get(f"/quiz/exam/attempts/{att2}/review", headers=H["sa1"])
    check("closing time is CACHED: 4 reviews = 1 call to the Admin Console", CALLS["assessment"] == 1, CALLS["assessment"])
    # organiser extends the closing time
    CLOSES_OVERRIDE[exA_closed] = "2099-01-01T00:00:00+00:00"; exam._closes_cache.clear()
    r = c.get(f"/quiz/exam/attempts/{att2}/review", headers=H["sa1"]); check("closing extended -> /review closes again (403)", r.status_code == 403, r.text[:200])
    res = c.get(f"/quiz/exam/attempts/{att2}", headers=H["sa1"]).json()
    check("result screen gives the SAME answer as /review (not available)", res["review"]["available"] is False, res.get("review"))
    # XP only on the first attempt
    exU = UNL["id"]; xps = []
    for _ in range(2):
        a_id = c.post("/quiz/exam/start", headers=H["sa2"], json={"assessment_id": exU}).json()["attempt"]["id"]
        xps.append(c.post(f"/quiz/exam/attempts/{a_id}/submit", headers=H["sa2"], json={"answers": []}).json()["gamification"]["xp_earned"])
    check("XP only for the FIRST finished attempt of an exam (30, then 0)", xps[0] > 0 and xps[1] == 0, xps)

    # ═════════════ profile ═════════════
    print("--- profile")
    sid_before = c.get("/profile/", headers=H["sa1"]).json()["school_id"]
    r = c.patch("/profile/onboard", headers=H["sa1"], json={"target_exams": ["SSC"], "ui_mode": "standard", "school_code": "WRONG-CODE"})
    check("onboard with a wrong code is IGNORED when a school is already set", r.status_code == 200 and r.json()["school_id"] == sid_before, r.text)
    r = c.patch("/profile/school", headers=H["sa1"], json={"school_code": "WRONG-CODE"}); check("PATCH school when set -> 409 (even with a wrong code)", r.status_code == 409, r.text)
    r = c.patch("/profile/school", headers=H["sa1"], json={"school_code": codeB}); check("cannot switch to another school (409)", r.status_code == 409, r.text)
    r = c.patch("/profile/onboard", headers=H["ns1"], json={"target_exams": ["SSC"], "ui_mode": "gamified", "school_code": codeB})
    check("student without a school joins via onboard", r.status_code == 200 and r.json()["school_id"] is not None, r.text)
    r = c.patch("/profile/school", headers=H["ns2"], json={"school_code": codeA}); check("student without a school joins via PATCH /profile/school", r.status_code == 200, r.text)
    codes = [c.patch("/profile/school", headers=H["ns3"], json={"school_code": "AAAA-AAAA"}).status_code for _ in range(11)]
    check("10 wrong codes by one student -> 400s, the 11th -> 429", codes[:10] == [400] * 10 and codes[10] == 429, codes)

    # ═════════════ deactivate / activate / new code ═════════════
    print("--- deactivate / activate / new code")
    school_cli("--deactivate", "Apex Coaching")
    check("deactivated school: its student gets 403", c.get("/gk/today", headers=H["sb1"]).status_code == 403)
    check("deactivated school: its join code stops working", c.post("/auth/check-school-code", json={"code": codeB}).status_code == 400)
    school_cli("--activate", "Apex Coaching")
    check("activated again: works", c.get("/gk/today", headers=H["sb1"]).status_code == 200 and c.post("/auth/check-school-code", json={"code": codeB}).status_code == 200)
    out = school_cli("--new-code", "Apex Coaching"); newB = CODE_RE.search(out).group(1)
    check("new code differs and the OLD one stops working", newB != codeB and c.post("/auth/check-school-code", json={"code": codeB}).status_code == 400 and c.post("/auth/check-school-code", json={"code": newB}).status_code == 200)

    # ═════════════ limits ═════════════
    print("--- limits")
    check("limits are read: 300 signups/hour, 100 wrong codes/15min per IP, 10 per student",
          auth.signup_limiter.max_fails == 300 and auth.school_code_limiter.max_fails == 100 and auth.school_code_user_limiter.max_fails == 10,
          (auth.signup_limiter.max_fails, auth.school_code_limiter.max_fails, auth.school_code_user_limiter.max_fails))
    st = [c.post("/auth/check-school-code", json={"code": "ZZZZ-ZZZZ"}).status_code for _ in range(105)]
    check("one IP: wrong codes 400 up to the limit, then 429", st[:99].count(400) >= 90 and 429 in st[95:], (st.count(400), st.count(429)))

print()
print("ALL PASSED" if not FAILS else f"{len(FAILS)} FAILED: {FAILS}")
sys.exit(1 if FAILS else 0)