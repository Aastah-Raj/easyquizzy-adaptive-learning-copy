"""
student_billing.py - a STUDENT pays for a plan inside the app (subscription tier, exam pass, or AI credits),
one order at a time (no Razorpay recurring Subscriptions/mandates - a "subscription" plan here is a
one-time order that extends premium_until by the plan's own interval, the same renew-by-period model
school_billing.py already uses for schools).

How it fits together:
  * public.billing_plans        the plan catalog (already live; routers/billing.py's GET /billing/plans reads it).
  * public.payments             one row per order, inserted with status='created' when the order is made
                                 (routers/billing.py POST /billing/razorpay/order), then flipped to 'captured'
                                 here once the payment is confirmed. razorpay_order_id is UNIQUE, so the same
                                 order can never be captured twice.
  * public.user_entitlements    tier / exam_passes / ai_credits / streak_freezes / premium_until per student
                                 (already live; routers/stats.py's GET /stats/entitlements reads it).
  * routers/billing.py           POST /billing/razorpay/order, POST /billing/razorpay/verify, and the
                                 razorpay_webhook (payment.captured branch) as a backstop.

TAGGING (the same Razorpay account is also used by another project): every order this app creates has
notes = {"app": "easyquizzy", "kind": "student_order", ...} (set in routers/billing.py). The webhook
receives a copy of every matching event for the WHOLE account, so parse_student_paid_event() below ignores
anything whose notes don't carry both of those - exactly like school_billing.parse_paid_event() already
ignores anything without a school_id in its notes.

Nothing here talks to the database at import time; the SQL steps are added to migrations.py (see
STUDENT_BILLING_STEPS).
"""
import logging

log = logging.getLogger("student_billing")

# Added to migrations.py -> _STEPS (safe to run again and again; a no-op if these tables already exist,
# which they may - see the plan notes on the pre-existing Supabase schema at
# supabase/migrations/20260509104727_*.sql).
STUDENT_BILLING_STEPS = [
    """
    CREATE TABLE IF NOT EXISTS public.user_entitlements (
        user_id         uuid        PRIMARY KEY,
        tier            text        NOT NULL DEFAULT 'free',
        exam_passes     text[]      NOT NULL DEFAULT '{}',
        ai_credits      integer     NOT NULL DEFAULT 0,
        streak_freezes  integer     NOT NULL DEFAULT 0,
        premium_until   timestamptz,
        updated_at      timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS public.payments (
        id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id              uuid        NOT NULL,
        plan_id              uuid        REFERENCES public.billing_plans(id),
        plan_code            text        NOT NULL,
        kind                 text        NOT NULL,        -- 'subscription' | 'one_time' | 'credits'
        razorpay_order_id    text        NOT NULL,
        razorpay_payment_id  text        UNIQUE,          -- set once captured; the dedupe key
        amount_paise         bigint      NOT NULL,
        currency             text        NOT NULL DEFAULT 'INR',
        status               text        NOT NULL DEFAULT 'created',   -- created | captured | failed
        notes                jsonb       NOT NULL DEFAULT '{}'::jsonb,
        created_at           timestamptz NOT NULL DEFAULT now(),
        updated_at           timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE UNIQUE INDEX IF NOT EXISTS payments_order_uidx ON public.payments (razorpay_order_id)",
    "CREATE INDEX IF NOT EXISTS payments_user_idx ON public.payments (user_id, created_at DESC)",
    # public.payments already existed in the live DB (from the pre-Python-backend Supabase schema) WITHOUT
    # a plan_code column, so the CREATE TABLE above was a no-op and never added it. Added separately here,
    # nullable (no DEFAULT needed), so it is safe to run against a table that may already have rows.
    "ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS plan_code text",
]


# ─── Razorpay webhook: what the event says ────────────────
def parse_student_paid_event(payload: dict):
    """
    Returns {"razorpay_order_id", "razorpay_payment_id", "amount_paise", "currency"} for a captured
    student order. Returns None for anything we do not act on (another event type, or a payment.captured
    event that is not one of ours - a school payment, or a payment from the other project sharing this
    Razorpay account). Raises ValueError for a damaged student payment (nothing is granted).
    """
    if not isinstance(payload, dict) or payload.get("event") != "payment.captured":
        return None
    inner = payload.get("payload") or {}
    pay = ((inner.get("payment") or {}).get("entity")) or {}
    notes = pay.get("notes")
    if not isinstance(notes, dict) or notes.get("app") != "easyquizzy" or notes.get("kind") != "student_order":
        return None                                    # not one of our student orders
    if pay.get("status") != "captured":
        return None                                    # money not captured (yet): do not grant anything

    order_id = str(pay.get("order_id") or "")
    payment_id = str(pay.get("id") or "")
    if not order_id.startswith("order_") or not payment_id.startswith("pay_"):
        raise ValueError("the event has no valid order/payment id")
    try:
        amount = int(pay.get("amount") or 0)
    except (TypeError, ValueError):
        raise ValueError("amount is not a number")
    currency = str(pay.get("currency") or "")
    if amount <= 0 or currency != "INR":
        raise ValueError("amount must be positive and in INR")
    return {"razorpay_order_id": order_id, "razorpay_payment_id": payment_id,
            "amount_paise": amount, "currency": currency}


# ─── Applying a payment ───────────────────────────────────
def apply_student_payment(conn, *, razorpay_order_id: str, razorpay_payment_id: str,
                          amount_paise: int, currency: str) -> dict:
    """
    Captures a student order and grants its plan's entitlements, in ONE transaction.
    -> {"status": "applied", "user_id": ..., "plan_code": ...}
       {"status": "duplicate"}       this order was already captured before: nothing changes
       {"status": "unknown_order"}   no payments row for this order_id (never created by
                                     POST /billing/razorpay/order), or its plan no longer exists
    Raises ValueError when the captured amount/currency does not match what the order was created for
    (nothing is granted; the caller logs it and answers "ignored" rather than retrying forever).
    The payments row is locked first, so the client's /verify call and a later webhook retry for the
    same order can never both apply it.
    """
    cur = conn.cursor()
    try:
        cur.execute(
            "SELECT id, user_id, plan_id, plan_code, amount_paise, currency, status "
            "FROM public.payments WHERE razorpay_order_id = %s FOR UPDATE",
            (razorpay_order_id,),
        )
        row = cur.fetchone()
        if not row:
            conn.rollback()
            return {"status": "unknown_order"}
        pay_row_id, user_id, plan_id, plan_code, expected_amount, expected_currency, status = row
        if status != "created":
            conn.rollback()
            return {"status": "duplicate"}
        if int(amount_paise) != int(expected_amount) or str(currency) != str(expected_currency):
            conn.rollback()
            raise ValueError(f"captured amount/currency ({amount_paise} {currency}) does not match the "
                              f"order ({expected_amount} {expected_currency})")

        cur.execute(
            "UPDATE public.payments SET status = 'captured', razorpay_payment_id = %s, updated_at = now() "
            "WHERE id = %s AND status = 'created' RETURNING id",
            (razorpay_payment_id, pay_row_id),
        )
        if cur.fetchone() is None:
            conn.rollback()
            return {"status": "duplicate"}

        cur.execute("SELECT entitlements, kind, interval, interval_count FROM public.billing_plans WHERE id = %s",
                    (plan_id,))
        plan = cur.fetchone()
        if plan is None:
            conn.rollback()
            return {"status": "unknown_order"}
        entitlements, plan_kind, interval, interval_count = plan
        entitlements = entitlements or {}

        cur.execute(
            "INSERT INTO public.user_entitlements (user_id) VALUES (%s) ON CONFLICT (user_id) DO NOTHING",
            (user_id,),
        )

        tier = entitlements.get("tier")
        add_credits = int(entitlements.get("ai_credits") or 0)
        add_freezes = int(entitlements.get("streak_freezes") or 0)
        exam_pass = entitlements.get("exam_pass")

        cur.execute(
            """
            UPDATE public.user_entitlements
            SET tier = COALESCE(%(tier)s, tier),
                ai_credits = ai_credits + %(credits)s,
                streak_freezes = streak_freezes + %(freezes)s,
                exam_passes = CASE WHEN %(pass)s IS NOT NULL AND NOT (%(pass)s = ANY(exam_passes))
                                   THEN array_append(exam_passes, %(pass)s) ELSE exam_passes END,
                updated_at = now()
            WHERE user_id = %(user_id)s
            """,
            {"tier": tier, "credits": add_credits, "freezes": add_freezes, "pass": exam_pass, "user_id": user_id},
        )

        if plan_kind == "subscription":
            cur.execute(
                """
                UPDATE public.user_entitlements
                SET premium_until = GREATEST(COALESCE(premium_until, now()), now()) + make_interval(
                        years  => CASE WHEN %(interval)s = 'yearly'  THEN %(count)s ELSE 0 END,
                        months => CASE WHEN %(interval)s = 'monthly' THEN %(count)s ELSE 0 END,
                        weeks  => CASE WHEN %(interval)s = 'weekly'  THEN %(count)s ELSE 0 END,
                        days   => CASE WHEN %(interval)s = 'daily'   THEN %(count)s ELSE 0 END
                    ),
                    updated_at = now()
                WHERE user_id = %(user_id)s
                """,
                {"interval": interval or "monthly", "count": interval_count or 1, "user_id": user_id},
            )

        conn.commit()
        log.info("Student payment applied: user=%s plan=%s order=%s pay=%s", user_id, plan_code,
                 razorpay_order_id, razorpay_payment_id)
        return {"status": "applied", "user_id": str(user_id), "plan_code": plan_code}
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
