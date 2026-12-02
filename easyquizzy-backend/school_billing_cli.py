"""
school_billing_cli.py - the owner's tool for school payments. Run it from the backend folder (next to main.py).

    python school_billing_cli.py --status                              every school: plan end date, days left, students
    python school_billing_cli.py --expiring [--days 30]                schools whose plan ends within N days (default 30)
    python school_billing_cli.py --payment-link "Sunrise School" --amount-inr 50000 [--months 12] [--valid-days 30]
                                                                       makes a Razorpay payment link for the school.
                                                                       Send the printed link to the school; when it pays,
                                                                       the webhook extends the plan by itself.
    python school_billing_cli.py --extend "Sunrise School" --months 12 [--amount-inr 50000]
                                                                       a payment that came another way (bank transfer,
                                                                       cheque): adds the months by hand and records it.
Options:  --yes   do not ask for confirmation

Needs in your LOCAL .env (never commit it) for --payment-link:   RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET
(use the rzp_test_... keys first; the live keys only when you are sure). The webhook itself runs on the server and
needs RAZORPAY_WEBHOOK_SECRET there.

IMPORTANT: like add_school.py it must use the SAME database as the live server. It shows the database name and asks
before it writes.
"""
import argparse
import os
import sys
import time
import uuid
from decimal import Decimal, InvalidOperation

from dotenv import load_dotenv

load_dotenv()

import httpx  # noqa: E402

from database import acquire, release  # noqa: E402
from school_billing import MAX_MONTHS, MIN_MONTHS, apply_school_payment  # noqa: E402


def show_database(cur) -> None:
    cur.execute("SELECT current_database(), current_user, (SELECT count(*) FROM public.schools)")
    db_name, db_user, n = cur.fetchone()
    print(f"Database: {db_name}  (user {db_user}),  schools in it now: {n}")


def confirm(args) -> None:
    if not args.yes and input("Is this the database the LIVE server uses? Type YES to continue: ").strip() != "YES":
        print("Cancelled.")
        sys.exit(1)


def find_school(cur, name):
    cur.execute("SELECT id, name FROM public.schools WHERE lower(name) = lower(%s)", (name,))
    row = cur.fetchone()
    if not row:
        print(f"No school called '{name}'.")
        sys.exit(1)
    return str(row[0]), row[1]


def parse_amount(raw) -> int:
    """Rupees (e.g. 50000 or 49999.50) -> paise, as a whole number."""
    try:
        paise = int((Decimal(str(raw)) * 100).to_integral_value())
    except (InvalidOperation, ValueError):
        print("--amount-inr must be a number, e.g. 50000")
        sys.exit(1)
    if paise < 100:
        print("--amount-inr must be at least 1 rupee.")
        sys.exit(1)
    return paise


def create_payment_link(school_id: str, school_name: str, amount_paise: int, months: int, valid_days: int) -> str:
    key_id, key_secret = os.getenv("RAZORPAY_KEY_ID", ""), os.getenv("RAZORPAY_KEY_SECRET", "")
    if not key_id or not key_secret:
        print("RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are not set in your local .env.")
        sys.exit(1)
    payload = {
        "amount": amount_paise,
        "currency": "INR",
        "accept_partial": False,
        "reference_id": f"sch-{school_id.replace('-', '')[:12]}-{int(time.time())}",   # max 40 characters
        "description": f"EasyQuizzy - {school_name} - {months} months"[:250],
        "expire_by": int(time.time()) + valid_days * 86400,
        "notify": {"sms": False, "email": False},
        "reminder_enable": False,
        # The webhook reads these notes. Only this tool writes them.
        # "app" tags it as ours in the Razorpay dashboard (the same account is also used by another
        # project) - the webhook itself still keys off "school_id", not "app".
        "notes": {"app": "easyquizzy", "school_id": school_id, "school_name": school_name[:100], "months": str(months)},
    }
    r = httpx.post("https://api.razorpay.com/v1/payment_links", json=payload, auth=(key_id, key_secret), timeout=30)
    if r.status_code >= 400:
        print(f"Razorpay refused the request (HTTP {r.status_code}): {r.text[:300]}")
        sys.exit(1)
    return r.json()["short_url"]


def main() -> None:
    p = argparse.ArgumentParser(description="School payments: status, payment links, manual payments")
    p.add_argument("--status", action="store_true")
    p.add_argument("--expiring", action="store_true")
    p.add_argument("--days", type=int, default=30)
    p.add_argument("--payment-link", metavar="SCHOOL")
    p.add_argument("--extend", metavar="SCHOOL")
    p.add_argument("--amount-inr")
    p.add_argument("--months", type=int, default=12)
    p.add_argument("--valid-days", type=int, default=30)
    p.add_argument("--yes", action="store_true")
    args = p.parse_args()

    if not (args.status or args.expiring or args.payment_link or args.extend):
        p.print_help()
        sys.exit(1)
    if (args.payment_link or args.extend) and not (MIN_MONTHS <= args.months <= MAX_MONTHS):
        print(f"--months must be between {MIN_MONTHS} and {MAX_MONTHS}.")
        sys.exit(1)

    conn = acquire()
    try:
        cur = conn.cursor()
        show_database(cur)

        if args.status or args.expiring:
            where = ("WHERE s.paid_until IS NOT NULL AND s.paid_until < now() + make_interval(days => %s)" if args.expiring else "")
            cur.execute(
                "SELECT s.name, s.is_active, s.paid_until, "
                "       (SELECT count(*) FROM public.profiles p WHERE p.school_id = s.id), "
                "       ceil(extract(epoch FROM (s.paid_until - now())) / 86400) "
                f"FROM public.schools s {where} ORDER BY s.paid_until NULLS FIRST, lower(s.name)",
                (args.days,) if args.expiring else (),
            )
            for name, active, paid_until, students, days_left in cur.fetchall():
                if paid_until is None:
                    plan = "no plan yet (students are on the free tier)"
                elif days_left is not None and days_left < 0:
                    plan = f"EXPIRED {paid_until:%Y-%m-%d}"
                else:
                    plan = f"until {paid_until:%Y-%m-%d} ({int(days_left)} days left)"
                print(f"  {name:30} {'active' if active else 'OFF':6} {students:4} student(s)   {plan}")
            return

        if args.payment_link:
            school_id, school_name = find_school(cur, args.payment_link)
            if not args.amount_inr:
                print("--amount-inr is needed, e.g. --amount-inr 50000 (the full price, GST included).")
                sys.exit(1)
            paise = parse_amount(args.amount_inr)
            print(f"School: {school_name}   Amount: Rs {paise / 100:,.2f}   Plan length: {args.months} month(s)")
            confirm(args)
            print("Payment link:", create_payment_link(school_id, school_name, paise, args.months, args.valid_days))
            print("Send it to the school. The plan is extended by itself when the school has paid.")
            return

        if args.extend:
            school_id, school_name = find_school(cur, args.extend)
            paise = parse_amount(args.amount_inr) if args.amount_inr else None
            print(f"School: {school_name}   Add {args.months} month(s) by hand"
                  + (f"   (amount Rs {paise / 100:,.2f})" if paise else ""))
            confirm(args)
            result = apply_school_payment(conn, school_id=school_id, payment_ref=f"manual-{uuid.uuid4().hex}",
                                          months=args.months, amount_paise=paise,
                                          currency="INR" if paise else None, source="manual")
            if result["status"] == "applied":
                print(f"Done. '{school_name}' now has its plan until {result['paid_until']:%Y-%m-%d}.")
            else:
                print("Nothing was changed:", result["status"])
                sys.exit(1)
            return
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