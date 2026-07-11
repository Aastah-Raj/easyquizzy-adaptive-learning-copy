from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel
from typing import List, Optional, Dict, Any
from database import get_db
from routers.auth import verify_token
from services.ai_service import generate_questions as ai_generate_questions
import uuid
import json

router = APIRouter(prefix="/admin", tags=["admin"])

def get_current_user(authorization: str = Header(...)):
    token = authorization.replace("Bearer ", "")
    return verify_token(token)

def require_admin(user=Depends(get_current_user), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("SELECT role FROM public.user_roles WHERE user_id = %s AND role = 'admin'", (user["sub"],))
    if not cur.fetchone():
        raise HTTPException(status_code=403, detail="Admin access required")
    cur.close()
    return user

# ─── Models ───────────────────────────────────────────────
class GenerateQuestionsRequest(BaseModel):
    exam_type: str = "general"
    topic: str = "math"
    difficulty: int = 3
    count: int = 5
    bloom_level: str = "understand"
    insert: bool = True

class AdsSettingsUpdate(BaseModel):
    tier: str
    ads_enabled: bool
    affiliates_enabled: bool

class BillingPlan(BaseModel):
    code: str
    name: str
    description: Optional[str] = None
    kind: str = "one_time"
    amount_paise: int = 9900
    currency: str = "INR"
    interval: Optional[str] = None
    interval_count: Optional[int] = None
    entitlements: Dict[str, Any] = {}
    features: List[str] = []
    active: bool = True
    sort_order: int = 100

class AffiliateProduct(BaseModel):
    kind: str = "book"
    title: str
    description: Optional[str] = None
    image_url: Optional[str] = None
    target_url: str
    vendor: Optional[str] = None
    price_cents: Optional[int] = None
    currency: Optional[str] = "INR"
    target_tiers: List[str] = ["free"]
    target_cohorts: List[str] = []
    target_topics: List[str] = []
    min_accuracy: float = 0
    max_accuracy: float = 1
    priority: int = 10
    active: bool = True

# ─── Generate Questions ───────────────────────────────────
@router.post("/generate-questions")
def generate_questions(body: GenerateQuestionsRequest, user=Depends(require_admin), db=Depends(get_db)):
    cur = db.cursor()

    # cache_key banao
    cache_key = f"{body.exam_type}:{body.topic}:{body.difficulty}:{body.count}"

    # Check cache — column naam hai: payload
    cur.execute("""
        SELECT id, payload FROM public.ai_generation_cache
        WHERE exam_type = %s AND topic = %s AND difficulty = %s AND count = %s
        LIMIT 1
    """, (body.exam_type, body.topic, body.difficulty, body.count))
    cached = cur.fetchone()

    if cached:
        questions = cached[1]
        job_id = str(uuid.uuid4())
        cur.execute("""
            INSERT INTO public.generation_jobs
            (id, requested_by, params, status, cache_hit, inserted_count)
            VALUES (%s, %s, %s::jsonb, 'completed', true, 0)
        """, (job_id, user["sub"], json.dumps({"topic": body.topic, "difficulty": body.difficulty, "count": body.count})))
        db.commit()
        cur.close()
        return {"cache_hit": True, "count": len(questions), "inserted": 0, "questions": questions}

    # Generate with AI
    try:
        questions = ai_generate_questions(
            topic=body.topic,
            exam=body.exam_type,
            difficulty=body.difficulty,
            count=body.count
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"AI generation failed: {str(e)}")

    inserted = 0
    if body.insert:
        for q in questions:
            cur.execute("""
                INSERT INTO public.question_bank
                (id, topic, difficulty, question, options, correct_index, explanation,
                 approved, source, irt_a, irt_b, irt_c)
                VALUES (%s, %s, %s, %s, %s::jsonb, %s, %s, true, 'ai', 1.0, %s, 0.25)
            """, (
                str(uuid.uuid4()), body.topic, body.difficulty,
                q["question"], json.dumps(q["options"]),
                q["correct_index"], q.get("explanation", ""),
                body.difficulty - 3
            ))
            inserted += 1

    # Save to cache — sahi columns: cache_key, model, payload
    cur.execute("""
        INSERT INTO public.ai_generation_cache
        (id, cache_key, exam_type, topic, difficulty, count, model, payload)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s::jsonb)
        ON CONFLICT (cache_key) DO UPDATE SET payload = EXCLUDED.payload, last_used_at = NOW()
    """, (
        str(uuid.uuid4()), cache_key,
        body.exam_type, body.topic, body.difficulty, body.count,
        "default", json.dumps(questions)
    ))

    # Save job
    job_id = str(uuid.uuid4())
    cur.execute("""
        INSERT INTO public.generation_jobs
        (id, requested_by, params, status, cache_hit, inserted_count)
        VALUES (%s, %s, %s::jsonb, 'completed', false, %s)
    """, (job_id, user["sub"], json.dumps({"topic": body.topic, "difficulty": body.difficulty, "count": body.count}), inserted))

    db.commit()
    cur.close()

    return {"cache_hit": False, "count": len(questions), "inserted": inserted, "questions": questions}

# ─── Get Recent Jobs ──────────────────────────────────────
@router.get("/generation-jobs")
def get_jobs(user=Depends(require_admin), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("""
        SELECT id, params, status, cache_hit, inserted_count, created_at
        FROM public.generation_jobs
        ORDER BY created_at DESC LIMIT 15
    """)
    rows = cur.fetchall()
    cur.close()
    return [{"id": r[0], "params": r[1], "status": r[2], "cache_hit": r[3],
             "inserted_count": r[4], "created_at": str(r[5])} for r in rows]

# ─── Ads Settings ─────────────────────────────────────────
@router.get("/ads-settings")
def get_ads_settings(user=Depends(require_admin), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("SELECT tier, ads_enabled, affiliates_enabled, updated_at FROM public.ads_settings ORDER BY tier")
    rows = cur.fetchall()
    cur.close()
    return [{"tier": r[0], "ads_enabled": r[1], "affiliates_enabled": r[2], "updated_at": str(r[3]) if r[3] else ""} for r in rows]

@router.put("/ads-settings")
def update_ads_settings(body: AdsSettingsUpdate, user=Depends(require_admin), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("""
        INSERT INTO public.ads_settings (tier, ads_enabled, affiliates_enabled, updated_by)
        VALUES (%s, %s, %s, %s)
        ON CONFLICT (tier) DO UPDATE
        SET ads_enabled = %s, affiliates_enabled = %s, updated_by = %s, updated_at = NOW()
    """, (body.tier, body.ads_enabled, body.affiliates_enabled, user["sub"],
          body.ads_enabled, body.affiliates_enabled, user["sub"]))
    db.commit()
    cur.close()
    return {"success": True}

# ─── Billing Plans ────────────────────────────────────────
@router.get("/billing-plans")
def get_billing_plans(user=Depends(require_admin), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("""
        SELECT id, code, name, description, kind, amount_paise, currency,
               interval, interval_count, entitlements, features, active, sort_order
        FROM public.billing_plans ORDER BY sort_order
    """)
    rows = cur.fetchall()
    cur.close()
    return [{"id": r[0], "code": r[1], "name": r[2], "description": r[3], "kind": r[4],
             "amount_paise": r[5], "currency": r[6], "interval": r[7], "interval_count": r[8],
             "entitlements": r[9], "features": r[10] or [], "active": r[11], "sort_order": r[12]} for r in rows]

@router.post("/billing-plans")
def create_billing_plan(body: BillingPlan, user=Depends(require_admin), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("""
        INSERT INTO public.billing_plans
        (id, code, name, description, kind, amount_paise, currency, interval,
         interval_count, entitlements, features, active, sort_order)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s)
    """, (str(uuid.uuid4()), body.code, body.name, body.description, body.kind,
          body.amount_paise, body.currency, body.interval, body.interval_count,
          json.dumps(body.entitlements), body.features, body.active, body.sort_order))
    db.commit()
    cur.close()
    return {"success": True}

@router.put("/billing-plans/{plan_id}")
def update_billing_plan(plan_id: str, body: BillingPlan, user=Depends(require_admin), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("""
        UPDATE public.billing_plans
        SET code=%s, name=%s, description=%s, kind=%s, amount_paise=%s,
            currency=%s, interval=%s, interval_count=%s, entitlements=%s::jsonb,
            features=%s, active=%s, sort_order=%s
        WHERE id=%s
    """, (body.code, body.name, body.description, body.kind, body.amount_paise,
          body.currency, body.interval, body.interval_count, json.dumps(body.entitlements),
          body.features, body.active, body.sort_order, plan_id))
    db.commit()
    cur.close()
    return {"success": True}

@router.delete("/billing-plans/{plan_id}")
def delete_billing_plan(plan_id: str, user=Depends(require_admin), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("DELETE FROM public.billing_plans WHERE id = %s", (plan_id,))
    db.commit()
    cur.close()
    return {"success": True}

# ─── Affiliate Products ───────────────────────────────────
@router.get("/affiliate-products")
def get_affiliate_products(user=Depends(require_admin), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("""
        SELECT id, kind, title, description, image_url, target_url, vendor,
               price_cents, currency, target_tiers, target_cohorts, target_topics,
               min_accuracy, max_accuracy, priority, active
        FROM public.affiliate_products ORDER BY priority DESC
    """)
    rows = cur.fetchall()
    cur.close()
    return [{"id": r[0], "kind": r[1], "title": r[2], "description": r[3], "image_url": r[4],
             "target_url": r[5], "vendor": r[6], "price_cents": r[7], "currency": r[8],
             "target_tiers": r[9] or [], "target_cohorts": r[10] or [], "target_topics": r[11] or [],
             "min_accuracy": float(r[12] or 0), "max_accuracy": float(r[13] or 1),
             "priority": r[14], "active": r[15]} for r in rows]

@router.post("/affiliate-products")
def create_affiliate_product(body: AffiliateProduct, user=Depends(require_admin), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("""
        INSERT INTO public.affiliate_products
        (id, kind, title, description, image_url, target_url, vendor, price_cents,
         currency, target_tiers, target_cohorts, target_topics, min_accuracy, max_accuracy, priority, active)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
    """, (str(uuid.uuid4()), body.kind, body.title, body.description, body.image_url,
          body.target_url, body.vendor, body.price_cents, body.currency,
          body.target_tiers, body.target_cohorts, body.target_topics,
          body.min_accuracy, body.max_accuracy, body.priority, body.active))
    db.commit()
    cur.close()
    return {"success": True}

@router.patch("/affiliate-products/{product_id}")
def update_affiliate_product(product_id: str, body: dict, user=Depends(require_admin), db=Depends(get_db)):
    cur = db.cursor()
    if "active" in body:
        cur.execute("UPDATE public.affiliate_products SET active = %s WHERE id = %s", (body["active"], product_id))
    db.commit()
    cur.close()
    return {"success": True}

@router.delete("/affiliate-products/{product_id}")
def delete_affiliate_product(product_id: str, user=Depends(require_admin), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("DELETE FROM public.affiliate_products WHERE id = %s", (product_id,))
    db.commit()
    cur.close()
    return {"success": True}

# ─── Cohort Metrics ───────────────────────────────────────
@router.get("/cohort-metrics")
def get_cohort_metrics(user=Depends(require_admin), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("""
        SELECT
            uc.label,
            COUNT(*) as users,
            ROUND(AVG(us.xp)) as avg_xp,
            ROUND(AVG(usp.accuracy * 100)) as avg_accuracy
        FROM public.user_cohorts uc
        LEFT JOIN public.user_stats us ON us.user_id = uc.user_id
        LEFT JOIN public.user_skill_profile usp ON usp.user_id = uc.user_id
        GROUP BY uc.label
        ORDER BY users DESC
    """)
    rows = cur.fetchall()
    cur.close()
    return [{"label": r[0], "users": r[1], "avg_xp": float(r[2] or 0),
            "completion_rate": float(r[3] or 0), "median_score": 0, "retention_7d": 0} for r in rows]

# ─── KPI Overview ─────────────────────────────────────────
@router.get("/kpi")
def get_kpi(user=Depends(require_admin), db=Depends(get_db)):
    cur = db.cursor()
    cur.execute("SELECT COUNT(*) FROM public.profiles")
    total_users = cur.fetchone()[0]
    cur.execute("SELECT COUNT(*) FROM public.question_bank WHERE approved = true")
    total_questions = cur.fetchone()[0]
    cur.execute("SELECT COUNT(*) FROM public.exam_attempts WHERE status = 'completed'")
    total_attempts = cur.fetchone()[0]
    cur.execute("SELECT AVG(accuracy) FROM public.exam_attempts WHERE status = 'completed'")
    avg_accuracy = cur.fetchone()[0]
    cur.close()
    return {
        "total_users": total_users,
        "total_questions": total_questions,
        "total_attempts": total_attempts,
        "avg_accuracy": round(float(avg_accuracy or 0) * 100, 1)
    }


# ─── Generate Daily GK ────────────────────────────────────
class GenerateGkRequest(BaseModel):
    count: int = 5

@router.post("/generate-gk")
def generate_gk(body: GenerateGkRequest, user=Depends(require_admin), db=Depends(get_db)):
    from services.ai_service import generate_gk_questions
    from datetime import date
    import uuid as uuid_lib

    cur = db.cursor()
    today = date.today()

    # Aaj ka set already hai?
    cur.execute("SELECT id FROM public.daily_gk_sets WHERE set_date = %s", (today,))
    if cur.fetchone():
        cur.close()
        raise HTTPException(status_code=400, detail="GK set already exists for today")

    # AI se questions generate karo
    try:
        questions = generate_gk_questions(
            articles=["Current affairs India today", "Latest news economy", "Sports updates India", "Science technology news", "International relations India"],
            count=body.count
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"AI generation failed: {str(e)}")

    # gk_questions table mein save karo
    question_ids = []
    categories = []
    for q in questions:
        qid = str(uuid_lib.uuid4())
        category = q.get("category", "national")
        cur.execute("""
            INSERT INTO public.gk_questions
            (id, category, question, options, correct_index, explanation, difficulty, approved)
            VALUES (%s, %s, %s, %s::jsonb, %s, %s, %s, true)
        """, (qid, category, q["question"], json.dumps(q["options"]), q["correct_index"], q.get("explanation", ""), 2))
        question_ids.append(qid)
        if category not in categories:
            categories.append(category)

    # daily_gk_sets mein aaj ka set banao
    set_id = str(uuid_lib.uuid4())
    cur.execute("""
        INSERT INTO public.daily_gk_sets (id, set_date, question_ids, categories)
        VALUES (%s, %s, %s::uuid[], %s)
    """, (set_id, today, question_ids, categories))

    db.commit()
    cur.close()

    return {"success": True, "count": len(questions), "set_id": set_id, "date": str(today)}