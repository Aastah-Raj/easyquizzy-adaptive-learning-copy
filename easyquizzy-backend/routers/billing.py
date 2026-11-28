import json
import logging
import os

from fastapi import APIRouter, Depends, HTTPException, Request
from starlette.concurrency import run_in_threadpool

from database import acquire, get_db, release
from school_billing import apply_school_payment, parse_paid_event, verify_signature

log = logging.getLogger("billing")

router = APIRouter(prefix="/billing", tags=["billing"])


# ─── Public plan list (unchanged) ─────────────────────────
@router.get("/plans")
def get_public_billing_plans(db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("""
        SELECT id, code, name, description, kind, amount_paise, currency,
               interval, interval_count, entitlements, features, active, sort_order
        FROM public.billing_plans WHERE active = true ORDER BY sort_order
    """)
    rows = cur.fetchall()
    cur.close()
    return [{"id": r[0], "code": r[1], "name": r[2], "description": r[3], "kind": r[4],
             "amount_paise": r[5], "currency": r[6], "interval": r[7], "interval_count": r[8],
             "entitlements": r[9], "features": r[10] or [], "active": r[11], "sort_order": r[12]} for r in rows]


# ─── Razorpay webhook: a SCHOOL paid ──────────────────────
# In the Razorpay dashboard (Settings > Webhooks) add:  https://<your backend>/billing/razorpay/webhook
# with ONLY the event "payment_link.paid" and a secret; put the same secret in RAZORPAY_WEBHOOK_SECRET (Render).
#
# Answers:
#   400  wrong / missing signature (not from Razorpay): nothing is done
#   200  handled, already counted before, or not something we act on (Razorpay must NOT retry these)
#   500  our own failure (database down ...): Razorpay tries again later, and a retry can never count twice
@router.post("/razorpay/webhook")
async def razorpay_webhook(request: Request):
    secret = os.getenv("RAZORPAY_WEBHOOK_SECRET", "")
    if not secret:
        log.error("RAZORPAY_WEBHOOK_SECRET is not set: a payment webhook arrived and was refused.")
        raise HTTPException(status_code=503, detail="Webhook is not configured")

    body = await request.body()
    if len(body) > 200_000:
        raise HTTPException(status_code=413, detail="Too large")
    if not verify_signature(body, request.headers.get("x-razorpay-signature", ""), secret):
        raise HTTPException(status_code=400, detail="Invalid signature")

    try:
        payload = json.loads(body)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid body")

    try:
        info = parse_paid_event(payload)
    except ValueError as e:
        # A damaged school payment: retrying would not fix it. It is written to the log so it can be handled by hand.
        log.error("School payment event could NOT be applied (%s). Check it in the Razorpay dashboard.", e)
        return {"status": "ignored"}
    if info is None:
        return {"status": "ignored"}

    result = await run_in_threadpool(_apply, info)
    if result["status"] == "unknown_school":
        log.error("A payment (%s) arrived for a school that does not exist (%s).", info["payment_ref"], info["school_id"])
    return {"status": result["status"]}


def _apply(info: dict) -> dict:
    conn = acquire()
    try:
        return apply_school_payment(conn, **info)
    finally:
        release(conn)