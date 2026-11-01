from fastapi import APIRouter, Depends, Header
from typing import Optional
from database import get_db
from routers.auth import verify_token

router = APIRouter(prefix="/recommendations", tags=["recommendations"])

def get_current_user(authorization: str = Header(...)):
    token = authorization.replace("Bearer ", "")
    return verify_token(token)

@router.get("/")
def get_recommendations(kind: Optional[str] = None, limit: int = 3,
                        user=Depends(get_current_user), db=Depends(get_db)):
    limit = max(1, min(limit, 20))      # CHANGED: a client can no longer ask for thousands of rows
    cur = db.cursor()

    # Get user accuracy
    cur.execute("SELECT accuracy FROM public.user_skill_profile WHERE user_id = %s", (user["sub"],))
    skill = cur.fetchone()
    accuracy = float(skill[0]) if skill else 0.5

    if kind:
        cur.execute("""
            SELECT id, kind, title, description, image_url, target_url, vendor, price_cents, currency
            FROM public.affiliate_products
            WHERE kind = %s
            AND (min_accuracy IS NULL OR min_accuracy <= %s)
            AND (max_accuracy IS NULL OR max_accuracy >= %s)
            ORDER BY RANDOM() LIMIT %s
        """, (kind, accuracy, accuracy, limit))
    else:
        cur.execute("""
            SELECT id, kind, title, description, image_url, target_url, vendor, price_cents, currency
            FROM public.affiliate_products
            WHERE (min_accuracy IS NULL OR min_accuracy <= %s)
            AND (max_accuracy IS NULL OR max_accuracy >= %s)
            ORDER BY RANDOM() LIMIT %s
        """, (accuracy, accuracy, limit))

    rows = cur.fetchall()
    cur.close()

    return [
        {
            "id": r[0], "kind": r[1], "title": r[2], "description": r[3],
            "image_url": r[4], "target_url": r[5], "vendor": r[6],
            "price_cents": r[7], "currency": r[8], "score": 1.0
        }
        for r in rows
    ]