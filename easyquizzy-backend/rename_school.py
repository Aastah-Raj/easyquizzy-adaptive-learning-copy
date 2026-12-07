"""
rename_school.py - change the NAME of an existing school (join code, students and key stay the same).

Run it from the backend folder (next to add_school.py), same as add_school.py. It uses the same database.

    python rename_school.py "Default School" "Delhi Public School"
    python rename_school.py "Default School" "Delhi Public School" --yes     (do not ask for confirmation)
"""
import argparse
import sys

from dotenv import load_dotenv

load_dotenv()

from database import acquire, release  # noqa: E402


def main() -> None:
    p = argparse.ArgumentParser(description="Rename a school")
    p.add_argument("old_name")
    p.add_argument("new_name")
    p.add_argument("--yes", action="store_true")
    args = p.parse_args()

    old, new = args.old_name.strip(), args.new_name.strip()
    if not old or not new:
        p.print_usage()
        sys.exit(1)

    conn = acquire()
    try:
        cur = conn.cursor()
        cur.execute("SELECT current_database(), current_user")
        db_name, db_user = cur.fetchone()
        print(f"Database: {db_name}  (user {db_user})")

        cur.execute("SELECT id, name FROM public.schools WHERE lower(name) = lower(%s)", (old,))
        rows = cur.fetchall()
        if len(rows) == 0:
            print(f"No school called '{old}'. Run:  python add_school.py --list")
            sys.exit(1)
        if len(rows) > 1:
            print(f"More than one school is called '{old}'. Nothing was changed.")
            sys.exit(1)

        cur.execute("SELECT 1 FROM public.schools WHERE lower(name) = lower(%s) AND id <> %s", (new, rows[0][0]))
        if cur.fetchone():
            print(f"A school called '{new}' already exists. Nothing was changed.")
            sys.exit(1)

        print(f"'{rows[0][1]}'  ->  '{new}'")
        if not args.yes and input("Is this the database the LIVE server uses? Type YES to continue: ").strip() != "YES":
            print("Cancelled.")
            sys.exit(1)

        cur.execute("UPDATE public.schools SET name = %s WHERE id = %s", (new, rows[0][0]))
        conn.commit()
        print(f"Done. The school is now called '{new}'.")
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
    