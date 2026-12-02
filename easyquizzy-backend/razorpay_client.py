"""
razorpay_client.py - thin wrapper around Razorpay's REST API for ORDERS (student in-app payments).

school_billing_cli.py talks to Razorpay directly for payment LINKS with the same auth pattern
(httpx + Basic auth with RAZORPAY_KEY_ID/RAZORPAY_KEY_SECRET); this module is for routers/billing.py's
order-based flow, which now runs on the SERVER (not just locally from the owner's machine), so
RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be set in Render's Environment tab too, not only in a
local .env.

Every order this module creates is tagged with notes.app = "easyquizzy" by the caller (routers/billing.py)
-- the SAME Razorpay account is also used by another project, and Razorpay delivers a copy of a matching
webhook event to every webhook URL configured for that event type account-wide, not just the one whose
order it was. Checking notes.app is what lets our webhook ignore an event meant for the other project
(see student_billing.parse_student_paid_event).
"""
import hashlib
import hmac
import os

import httpx

API_BASE = "https://api.razorpay.com/v1"


class RazorpayError(RuntimeError):
    pass


def _auth() -> tuple:
    key_id, key_secret = os.getenv("RAZORPAY_KEY_ID", ""), os.getenv("RAZORPAY_KEY_SECRET", "")
    if not key_id or not key_secret:
        raise RazorpayError("RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are not set")
    return key_id, key_secret


def key_id() -> str:
    """The public key id, safe to send to the app (never the secret)."""
    return _auth()[0]


def create_order(*, amount_paise: int, currency: str, receipt: str, notes: dict) -> dict:
    key, secret = _auth()
    r = httpx.post(
        f"{API_BASE}/orders", auth=(key, secret), timeout=30,
        json={"amount": amount_paise, "currency": currency, "receipt": receipt, "notes": notes},
    )
    if r.status_code >= 400:
        raise RazorpayError(f"Razorpay order creation failed (HTTP {r.status_code}): {r.text[:300]}")
    return r.json()


def fetch_payment(payment_id: str) -> dict:
    key, secret = _auth()
    r = httpx.get(f"{API_BASE}/payments/{payment_id}", auth=(key, secret), timeout=30)
    if r.status_code >= 400:
        raise RazorpayError(f"Could not fetch payment {payment_id} (HTTP {r.status_code}): {r.text[:300]}")
    return r.json()


def verify_order_signature(order_id: str, payment_id: str, signature: str) -> bool:
    """Razorpay Checkout signs `order_id|payment_id` with HMAC-SHA256 (hex) using the key secret."""
    if not order_id or not payment_id or not signature:
        return False
    _, secret = _auth()
    expected = hmac.new(secret.encode(), f"{order_id}|{payment_id}".encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature.strip())
