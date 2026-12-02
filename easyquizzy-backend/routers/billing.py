import json
import logging
import os
import time

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

import razorpay_client
from database import acquire, get_db, release
from routers.auth import verify_token
from school_billing import apply_school_payment, parse_paid_event, verify_signature
from student_billing import apply_student_payment, parse_student_paid_event

log = logging.getLogger("billing")

router = APIRouter(prefix="/billing", tags=["billing"])


def get_current_user(authorization: str = Header(...)):
    token = authorization.replace("Bearer ", "")
    return verify_token(token)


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


# ─── Student pays inside the app: create a Razorpay order ─
# Amount always comes from public.billing_plans, never from the client (a tampered amount would let
# someone buy Premium for ₹1). notes.app = "easyquizzy" tags every order for the shared Razorpay account
# (see razorpay_client.py and student_billing.py's module docstring) so our webhook never mis-applies an
# event meant for the other project, and so the two projects' payments are tellable apart in the dashboard.
class CreateOrderBody(BaseModel):
    plan_code: str


@router.post("/razorpay/order")
def create_student_order(body: CreateOrderBody, user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute(
        "SELECT id, name, code, kind, amount_paise, currency FROM public.billing_plans "
        "WHERE code = %s AND active = true",
        (body.plan_code,),
    )
    plan = cur.fetchone()
    cur.close()
    if not plan:
        raise HTTPException(status_code=404, detail="No such plan.")
    plan_id, plan_name, plan_code, plan_kind, amount_paise, currency = plan
    if not amount_paise or amount_paise <= 0:
        raise HTTPException(status_code=400, detail="This plan is free; there is nothing to pay for.")

    user_id = user["sub"]
    receipt = f"eqz_{plan_code}_{user_id[:8]}_{int(time.time())}"
    notes = {"app": "easyquizzy", "kind": "student_order", "user_id": user_id, "plan_code": plan_code}
    try:
        order = razorpay_client.create_order(amount_paise=amount_paise, currency=currency, receipt=receipt, notes=notes)
    except razorpay_client.RazorpayError as e:
        log.error("Could not create a Razorpay order for plan %s: %s", plan_code, e)
        raise HTTPException(status_code=502, detail="Could not start the payment. Please try again.")

    cur = db.cursor()
    cur.execute(
        "INSERT INTO public.payments (user_id, plan_id, plan_code, kind, razorpay_order_id, amount_paise, "
        "currency, status, notes) VALUES (%s, %s, %s, %s, %s, %s, %s, 'created', %s::jsonb)",
        (user_id, plan_id, plan_code, plan_kind, order["id"], amount_paise, currency, json.dumps(notes)),
    )
    db.commit()
    cur.close()

    return {
        "order_id": order["id"], "amount": amount_paise, "currency": currency,
        "key_id": razorpay_client.key_id(),
        "plan": {"id": str(plan_id), "name": plan_name, "code": plan_code},
    }


# ─── Student pays inside the app: verify the result ───────
# Two layers, same as school_billing's webhook: the HMAC signature, then a direct fetch from Razorpay's
# own Payments API confirming "captured" and the order id - the client's checkout success callback is
# never trusted by itself. apply_student_payment() is idempotent, so a webhook delivery for the same
# order later (see the webhook branch below) changes nothing.
class VerifyPaymentBody(BaseModel):
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str


@router.post("/razorpay/verify")
def verify_student_payment(body: VerifyPaymentBody, user=Depends(get_current_user), db=Depends(get_db)):
    if not razorpay_client.verify_order_signature(body.razorpay_order_id, body.razorpay_payment_id, body.razorpay_signature):
        raise HTTPException(status_code=400, detail="Payment could not be verified.")

    cur = db.cursor()
    cur.execute("SELECT user_id FROM public.payments WHERE razorpay_order_id = %s", (body.razorpay_order_id,))
    row = cur.fetchone()
    cur.close()
    if not row or str(row[0]) != str(user["sub"]):
        raise HTTPException(status_code=404, detail="No such order.")

    try:
        payment = razorpay_client.fetch_payment(body.razorpay_payment_id)
    except razorpay_client.RazorpayError as e:
        log.error("Could not confirm payment %s with Razorpay: %s", body.razorpay_payment_id, e)
        raise HTTPException(status_code=502, detail="Could not confirm the payment. Please try again shortly.")

    if payment.get("status") != "captured" or payment.get("order_id") != body.razorpay_order_id:
        raise HTTPException(status_code=400, detail=f"Payment not verified as captured (status={payment.get('status')}).")

    try:
        result = apply_student_payment(
            db, razorpay_order_id=body.razorpay_order_id, razorpay_payment_id=body.razorpay_payment_id,
            amount_paise=int(payment.get("amount") or 0), currency=str(payment.get("currency") or ""),
        )
    except ValueError as e:
        log.error("Student payment event could NOT be applied (%s). Check it in the Razorpay dashboard.", e)
        raise HTTPException(status_code=400, detail="Payment amount did not match the order.")
    return {"status": result["status"]}


# ─── Razorpay webhook: a SCHOOL paid, or a STUDENT order was captured ─────
# In the Razorpay dashboard (Settings > Webhooks) add:  https://<your backend>/billing/razorpay/webhook
# with the events "payment_link.paid" (school payments) AND "payment.captured" (student orders, as a
# backstop for POST /billing/razorpay/verify) and a secret; put the same secret in RAZORPAY_WEBHOOK_SECRET
# (Render). Both branches ignore anything not tagged as ours (see parse_paid_event / parse_student_paid_event),
# so this one endpoint is safe even though the same Razorpay account is shared with another project.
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
    if info is not None:
        result = await run_in_threadpool(_apply, info)
        if result["status"] == "unknown_school":
            log.error("A payment (%s) arrived for a school that does not exist (%s).", info["payment_ref"], info["school_id"])
        return {"status": result["status"]}

    # Not a school payment link: see if it is a STUDENT order's payment.captured instead (a backstop for
    # when the app's own POST /billing/razorpay/verify call never happened - closed app mid-checkout etc.).
    # Anything whose notes are not ours (another event type, or the other project sharing this Razorpay
    # account) is ignored here, never applied - see student_billing.parse_student_paid_event.
    try:
        student_info = parse_student_paid_event(payload)
    except ValueError as e:
        log.error("Student payment event could NOT be applied (%s). Check it in the Razorpay dashboard.", e)
        return {"status": "ignored"}
    if student_info is None:
        return {"status": "ignored"}

    result = await run_in_threadpool(_apply_student, student_info)
    if result["status"] == "unknown_order":
        log.error("A payment.captured event (%s) arrived for an order we never created.", student_info["razorpay_payment_id"])
    return {"status": result["status"]}


def _apply(info: dict) -> dict:
    conn = acquire()
    try:
        return apply_school_payment(conn, **info)
    finally:
        release(conn)


def _apply_student(info: dict) -> dict:
    conn = acquire()
    try:
        return apply_student_payment(conn, **info)
    finally:
        release(conn)