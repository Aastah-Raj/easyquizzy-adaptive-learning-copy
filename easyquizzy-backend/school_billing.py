"""
school_billing.py - a school pays ONCE for a period (e.g. 12 months); its students get "premium" while it lasts.

How it fits together:
  * schools.paid_until          until when the school has paid. NULL = never paid (students stay on the free tier,
                                exactly like today: nothing is switched off).
  * school_payments             one row per payment (Razorpay payment id, or "manual-..." for a bank transfer).
                                payment_ref is UNIQUE, so the same payment can never be counted twice.
  * routers/billing.py          POST /billing/razorpay/webhook: checks Razorpay's signature, then calls
                                apply_school_payment().
  * routers/stats.py            /stats/entitlements shows tier "premium" to every student of a school that has paid.
  * school_billing_cli.py       you: make a payment link for a school, add a bank-transfer payment, see who expires.

A payment EXTENDS the period: a school that renews early does not lose the days it has left
(new paid_until = max(old paid_until, now) + months).

Nothing here talks to the database at import time; the SQL steps are added to migrations.py (see SCHOOL_BILLING_STEPS).
"""
import hashlib
import hmac
import logging
import uuid

log = logging.getLogger("school_billing")

# Added to migrations.py -> _STEPS (safe to run again and again).
SCHOOL_BILLING_STEPS = [
    "ALTER TABLE public.schools ADD COLUMN IF NOT EXISTS paid_until timestamptz",
    """
    CREATE TABLE IF NOT EXISTS public.school_payments (
        id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
        school_id     uuid        NOT NULL REFERENCES public.schools(id),
        payment_ref   text        NOT NULL,        -- Razorpay payment id (pay_...) or 'manual-...'
        source        text        NOT NULL DEFAULT 'razorpay',
        amount_paise  bigint,
        currency      text,
        months        int         NOT NULL,
        period_start  timestamptz,
        period_end    timestamptz,
        created_at    timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS school_payments_ref_uidx ON public.school_payments (payment_ref)",
    "CREATE INDEX IF NOT EXISTS school_payments_school_idx ON public.school_payments (school_id, created_at DESC)",
]

MIN_MONTHS, MAX_MONTHS = 1, 36


# ─── Razorpay webhook: signature ──────────────────────────
def verify_signature(body: bytes, signature: str, secret: str) -> bool:
    """Razorpay signs the RAW request body with HMAC-SHA256 (hex) using the webhook secret."""
    if not body or not signature or not secret:
        return False
    expected = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature.strip())


# ─── Razorpay webhook: what the event says ────────────────
def parse_paid_event(payload: dict):
    """
    Returns {"school_id", "payment_ref", "amount_paise", "currency", "months"} for a paid school payment link.
    Returns None for anything we do not act on (another event type, a payment link that is not ours, a payment
    that is not captured yet). Raises ValueError for a school payment that is damaged (nothing is granted).
    The school id comes from the payment link's NOTES, which only we write (school_billing_cli.py).
    """
    if not isinstance(payload, dict) or payload.get("event") != "payment_link.paid":
        return None
    inner = payload.get("payload") or {}
    link = ((inner.get("payment_link") or {}).get("entity")) or {}
    pay = ((inner.get("payment") or {}).get("entity")) or {}
    notes = link.get("notes")
    if not isinstance(notes, dict) or "school_id" not in notes:
        return None                                    # not one of our school links
    if pay.get("status") != "captured":
        return None                                    # money not captured (yet): do not grant anything

    try:
        school_id = str(uuid.UUID(str(notes["school_id"])))
    except ValueError:
        raise ValueError("school_id in the payment link notes is not a valid id")
    payment_ref = str(pay.get("id") or "")
    if not payment_ref.startswith("pay_"):
        raise ValueError("the event has no valid payment id")
    try:
        amount = int(pay.get("amount") or 0)
        months = int(notes.get("months", 12))
    except (TypeError, ValueError):
        raise ValueError("amount or months is not a number")
    currency = str(pay.get("currency") or "")
    if amount <= 0 or currency != "INR":
        raise ValueError("amount must be positive and in INR")
    if not (MIN_MONTHS <= months <= MAX_MONTHS):
        raise ValueError(f"months must be between {MIN_MONTHS} and {MAX_MONTHS}")
    return {"school_id": school_id, "payment_ref": payment_ref, "amount_paise": amount,
            "currency": currency, "months": months}


# ─── Applying a payment ───────────────────────────────────
def apply_school_payment(conn, *, school_id: str, payment_ref: str, months: int,
                         amount_paise=None, currency=None, source: str = "razorpay") -> dict:
    """
    Records the payment and moves schools.paid_until forward by `months`, in ONE transaction.
    -> {"status": "applied", "paid_until": ..., "period_start": ...}
       {"status": "duplicate"}       this payment_ref was counted before: nothing changes
       {"status": "unknown_school"}  no such school: nothing changes
    Any other problem raises (the transaction is rolled back; the webhook then answers 500, so Razorpay tries again).
    The school row is locked first, so two events for the same school can never overwrite each other.
    """
    if not (MIN_MONTHS <= int(months) <= MAX_MONTHS):
        raise ValueError("months out of range")
    cur = conn.cursor()
    try:
        cur.execute(
            "SELECT GREATEST(COALESCE(paid_until, now()), now()) FROM public.schools WHERE id = %s FOR UPDATE",
            (school_id,),
        )
        row = cur.fetchone()
        if not row:
            conn.rollback()
            return {"status": "unknown_school"}
        period_start = row[0]

        cur.execute(
            """
            INSERT INTO public.school_payments (school_id, payment_ref, source, amount_paise, currency, months)
            VALUES (%s, %s, %s, %s, %s, %s)
            ON CONFLICT (payment_ref) DO NOTHING
            RETURNING id
            """,
            (school_id, payment_ref, source, amount_paise, currency, int(months)),
        )
        if cur.fetchone() is None:
            conn.rollback()
            return {"status": "duplicate"}

        cur.execute(
            "UPDATE public.schools SET paid_until = %s::timestamptz + make_interval(months => %s) "
            "WHERE id = %s RETURNING paid_until",
            (period_start, int(months), school_id),
        )
        paid_until = cur.fetchone()[0]
        cur.execute(
            "UPDATE public.school_payments SET period_start = %s, period_end = %s WHERE payment_ref = %s",
            (period_start, paid_until, payment_ref),
        )
        conn.commit()
        log.info("School payment applied: school=%s ref=%s months=%s paid_until=%s",
                 school_id, payment_ref, months, paid_until)
        return {"status": "applied", "paid_until": paid_until, "period_start": period_start}
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()