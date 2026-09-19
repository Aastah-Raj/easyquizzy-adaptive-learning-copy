from fastapi import APIRouter, Depends
from database import get_db

router = APIRouter(prefix="/billing", tags=["billing"])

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