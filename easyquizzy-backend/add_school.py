"""
add_school.py - add a school, change its key, list the schools and their JOIN CODES, or make a new code.
The Admin Console key is stored ENCRYPTED in the student database.

Run it from the backend folder (next to main.py). IMPORTANT: it must use the SAME database and the SAME
SCHOOL_KEY_SECRET as the live server - otherwise the live server can not read the key (every student of that
school would get "School setup problem"). The script shows which database it is connected to and asks before it writes.

    python add_school.py "Sunrise School"                 asks for the key (it does not stay in your shell history)
    python add_school.py "Sunrise School" eql_live_xxxxx
    python add_school.py --update "Sunrise School"        gives an existing school a NEW key
    python add_school.py --list                           every school with its join code (never the keys)
    python add_school.py --new-code "Sunrise School"      a NEW join code (the old one stops working at once)
    python add_school.py --deactivate "Sunrise School"    switch a school OFF (its students get "school is not active")
    python add_school.py --activate "Sunrise School"      switch it on again
Options:  --skip-check   do not test the key with the Admin Console first
          --yes          do not ask for confirmation

Adding a school prints its JOIN CODE (like K7M2-QX9P): give it to the school's teacher. Students type it when
they sign up (or in "choose your school"). Anybody who knows the code can join the school, so if it leaks, make a
new one with --new-code.

Before saving a key it TESTS it against the Admin Console (this can take up to 2 minutes if it is asleep).
Questions and the catalog must work; the exams scope only gives a warning (a school that has no exams is fine).

To move a student (wrong school chosen):
    UPDATE public.profiles SET school_id = (SELECT id FROM public.schools WHERE lower(name) = lower('Sunrise School'))
    WHERE id = (SELECT id FROM app_auth.users WHERE lower(email) = 'student@example.com');
"""
import argparse
import getpass
import sys

from dotenv import load_dotenv

load_dotenv()

import httpx  # noqa: E402

from database import acquire, release  # noqa: E402
from school_service import encrypt_key, format_join_code, generate_join_code  # noqa: E402


def check_key(key: str) -> bool:
    """True if the key works for questions + catalog. The exams scope only gives a warning."""
    from admin_api_client import ADMIN_API_BASE_URL, fetch_assessments, fetch_catalog, fetch_questions
    if not ADMIN_API_BASE_URL:
        print("ADMIN_API_BASE_URL is not set, so the key can not be tested (use --skip-check to save it anyway).")
        return False
    print("Testing the key with the Admin Console (up to 2 minutes if it is asleep)...")
    ok = True

    def attempt(label, fn, required=True):
        nonlocal ok
        try:
            result = fn()
            print(f"  OK    {label}")
            return result
        except httpx.HTTPStatusError as e:
            code = e.response.status_code
            why = ("wrong key, or the key lacks this scope" if code in (401, 403)
                   else "the Admin Console itself returned an error - not necessarily a wrong key" if code >= 500
                   else "the request was refused")
            print(f"  {'FAIL' if required else 'WARN'}  {label}: HTTP {code} ({why})")
            if required:
                ok = False
        except Exception as e:  # noqa: BLE001
            print(f"  {'FAIL' if required else 'WARN'}  {label}: {e}")
            if required:
                ok = False
        return None

    questions = attempt("questions with answers  (read:questions + read:answers)", lambda: fetch_questions(limit=1, api_key=key))
    if questions == []:
        print("  NOTE  this workspace has no approved questions yet - its students would see 'No questions found'")
    attempt("catalog", lambda: fetch_catalog(force=True, api_key=key))
    attempt("exams                    (read:assessments)", lambda: fetch_assessments(force=True, api_key=key), required=False)
    return ok


def show_database(cur) -> None:
    cur.execute("SELECT current_database(), current_user, (SELECT count(*) FROM public.schools)")
    db_name, db_user, n = cur.fetchone()
    print(f"Database: {db_name}  (user {db_user}),  schools in it now: {n}")


def confirm(args) -> None:
    if not args.yes and input("Is this the database the LIVE server uses? Type YES to continue: ").strip() != "YES":
        print("Cancelled.")
        sys.exit(1)


def new_unique_code(cur) -> str:
    for _ in range(20):
        code = generate_join_code()
        cur.execute("SELECT 1 FROM public.schools WHERE join_code = %s", (code,))
        if not cur.fetchone():
            return code
    raise RuntimeError("could not make a unique join code")


def main() -> None:
    p = argparse.ArgumentParser(description="Add a school, change its key, list schools, or make a new join code")
    p.add_argument("name", nargs="?")
    p.add_argument("key", nargs="?")
    p.add_argument("--update", action="store_true", help="change the key of an existing school")
    p.add_argument("--list", action="store_true", help="list the schools with their join codes")
    p.add_argument("--new-code", action="store_true", help="make a new join code for a school")
    p.add_argument("--deactivate", action="store_true", help="switch a school off")
    p.add_argument("--activate", action="store_true", help="switch a school on again")
    p.add_argument("--skip-check", action="store_true")
    p.add_argument("--yes", action="store_true")
    args = p.parse_args()

    conn = acquire()
    try:
        cur = conn.cursor()

        if args.list:
            show_database(cur)
            cur.execute("SELECT name, join_code, is_active, (SELECT count(*) FROM public.profiles p WHERE p.school_id = s.id) "
                        "FROM public.schools s ORDER BY lower(name)")
            for name, code, active, students in cur.fetchall():
                print(f"  {name:30} code {format_join_code(code or ''):10}  {'active' if active else 'OFF':6}  {students} student(s)")
            return

        if not args.name or not args.name.strip():
            p.print_usage()
            sys.exit(1)
        name = args.name.strip()

        if args.deactivate or args.activate:
            show_database(cur)
            confirm(args)
            on = bool(args.activate)
            cur.execute("UPDATE public.schools SET is_active = %s WHERE lower(name) = lower(%s) RETURNING id", (on, name))
            row = cur.fetchone()
            if not row:
                conn.rollback()
                print(f"No school called '{name}'.")
                sys.exit(1)
            cur.execute("SELECT count(*) FROM public.profiles WHERE school_id = %s", (row[0],))
            students = cur.fetchone()[0]
            conn.commit()
            if on:
                print(f"School '{name}' is ON again ({students} student(s) can use the app and its join code works).")
            else:
                print(f"School '{name}' is OFF: its {students} student(s) now get 'school is not active', and its join code does not work.")
            return

        if args.new_code:
            show_database(cur)
            confirm(args)
            code = new_unique_code(cur)
            cur.execute("UPDATE public.schools SET join_code = %s WHERE lower(name) = lower(%s)", (code, name))
            if cur.rowcount == 0:
                conn.rollback()
                print(f"No school called '{name}'.")
                sys.exit(1)
            conn.commit()
            print(f"New join code for '{name}': {format_join_code(code)}   (the old code does not work any more)")
            return

        key = (args.key or getpass.getpass("Admin Console API key: ")).strip()
        if not key:
            print("A key is needed.")
            sys.exit(1)

        show_database(cur)
        if not args.update:
            cur.execute("SELECT (SELECT count(*) FROM public.schools), (SELECT count(*) FROM public.profiles WHERE school_id IS NULL)")
            n_schools, n_no_school = cur.fetchone()
            if n_schools == 0 and n_no_school > 0:
                print(f"\nWARNING: there are {n_no_school} existing student(s) without a school and no school exists yet.\n"
                      "If you add this school first, the 'Default School' (made from ADMIN_API_KEY when the server starts)\n"
                      "will NOT be created and every existing student will have to enter a join code.\n"
                      "Normally: start the server once with ADMIN_API_KEY and SCHOOL_KEY_SECRET set, look for\n"
                      "'Default School created' in the log, and only then add more schools.\n")
        confirm(args)

        if not args.skip_check and not check_key(key):
            print("The key did not pass the test, nothing was saved. Fix the key / its scopes, or use --skip-check.")
            sys.exit(1)

        enc = encrypt_key(key)
        if args.update:
            cur.execute("UPDATE public.schools SET api_key_enc = %s WHERE lower(name) = lower(%s)", (enc, name))
            if cur.rowcount == 0:
                conn.rollback()
                print(f"No school called '{name}'.")
                sys.exit(1)
            conn.commit()
            print(f"Key of '{name}' changed.")
        else:
            code = new_unique_code(cur)
            cur.execute("INSERT INTO public.schools (name, api_key_enc, join_code) VALUES (%s, %s, %s) RETURNING id",
                        (name, enc, code))
            school_id = cur.fetchone()[0]
            conn.commit()
            print(f"Added school '{name}' (id {school_id}).")
            print(f"JOIN CODE for its students: {format_join_code(code)}")
        cur.close()
    except SystemExit:
        raise
    except Exception as e:  # noqa: BLE001
        conn.rollback()
        print(f"Failed: {e}")
        sys.exit(1)
    finally:
        release(conn)


if __name__ == "__main__":
    main()