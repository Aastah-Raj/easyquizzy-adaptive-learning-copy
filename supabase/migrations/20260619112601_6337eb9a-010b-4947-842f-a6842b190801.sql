CREATE TABLE public.affiliate_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('ad','book','course','affiliate')),
  title text NOT NULL,
  description text,
  image_url text,
  target_url text NOT NULL,
  vendor text,
  price_cents integer,
  currency text DEFAULT 'INR',
  target_tiers text[] NOT NULL DEFAULT ARRAY['free','premium','pro']::text[],
  target_cohorts text[] NOT NULL DEFAULT ARRAY[]::text[],
  target_topics text[] NOT NULL DEFAULT ARRAY[]::text[],
  min_accuracy numeric NOT NULL DEFAULT 0,
  max_accuracy numeric NOT NULL DEFAULT 1,
  priority integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);

GRANT SELECT ON public.affiliate_products TO authenticated;
GRANT ALL ON public.affiliate_products TO service_role;

ALTER TABLE public.affiliate_products ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated can read active products"
  ON public.affiliate_products FOR SELECT TO authenticated
  USING (active = true OR public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can insert products"
  ON public.affiliate_products FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can update products"
  ON public.affiliate_products FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can delete products"
  ON public.affiliate_products FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER trg_affiliate_products_updated_at
  BEFORE UPDATE ON public.affiliate_products
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

CREATE INDEX idx_affiliate_products_active_kind ON public.affiliate_products(active, kind);

-- Recommendation engine: score products for a user by combining
-- subscription tier, cohort label, recent accuracy and weak topics.
CREATE OR REPLACE FUNCTION public.recommend_for_user(
  _user_id uuid,
  _kind text DEFAULT NULL,
  _limit integer DEFAULT 5
)
RETURNS TABLE(
  id uuid,
  kind text,
  title text,
  description text,
  image_url text,
  target_url text,
  vendor text,
  price_cents integer,
  currency text,
  score numeric
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH user_tier AS (
    SELECT coalesce(ue.tier, 'free') AS tier
    FROM public.profiles p
    LEFT JOIN public.user_entitlements ue ON ue.user_id = p.id
    WHERE p.id = _user_id
  ),
  user_cohort AS (
    SELECT label::text AS cohort FROM public.user_cohorts WHERE user_id = _user_id
  ),
  user_acc AS (
    SELECT coalesce(avg(accuracy)::numeric, 0.5) AS avg_acc
    FROM public.exam_attempts
    WHERE user_id = _user_id AND status='submitted'
      AND submitted_at >= now() - interval '30 days'
  ),
  weak_topics AS (
    SELECT topic, avg(accuracy)::numeric AS topic_acc, count(*) as n
    FROM public.exam_attempts
    WHERE user_id = _user_id AND status='submitted' AND topic IS NOT NULL
      AND submitted_at >= now() - interval '60 days'
    GROUP BY topic
    ORDER BY avg(accuracy) ASC
    LIMIT 5
  ),
  weak_topic_set AS (
    SELECT coalesce(array_agg(topic), ARRAY[]::text[]) AS topics FROM weak_topics
  )
  SELECT
    pr.id, pr.kind, pr.title, pr.description, pr.image_url, pr.target_url,
    pr.vendor, pr.price_cents, pr.currency,
    -- Score: priority + tier match + cohort match + topic overlap + accuracy band fit
    (pr.priority
      + CASE WHEN (SELECT tier FROM user_tier) = ANY(pr.target_tiers) THEN 10 ELSE -5 END
      + CASE WHEN (SELECT cohort FROM user_cohort) = ANY(pr.target_cohorts) THEN 8 ELSE 0 END
      + CASE WHEN cardinality(pr.target_topics) = 0 THEN 0
             ELSE cardinality(
               ARRAY(SELECT unnest(pr.target_topics) INTERSECT SELECT unnest((SELECT topics FROM weak_topic_set)))
             ) * 6 END
      + CASE WHEN (SELECT avg_acc FROM user_acc) BETWEEN pr.min_accuracy AND pr.max_accuracy THEN 4 ELSE -3 END
    )::numeric AS score
  FROM public.affiliate_products pr
  WHERE pr.active = true
    AND (_kind IS NULL OR pr.kind = _kind)
    AND (SELECT tier FROM user_tier) = ANY(pr.target_tiers)
  ORDER BY score DESC, pr.priority DESC, pr.created_at DESC
  LIMIT greatest(_limit, 1);
$$;

GRANT EXECUTE ON FUNCTION public.recommend_for_user(uuid, text, integer) TO authenticated, service_role;

-- Seed a few starter recommendations so the UI is not empty out of the box.
INSERT INTO public.affiliate_products
  (kind, title, description, target_url, vendor, target_cohorts, target_topics, min_accuracy, max_accuracy, priority)
VALUES
  ('book', 'High-Yield GK Compendium',
   'Curated general knowledge for competitive exams.',
   'https://example.com/gk-book', 'PrepHouse',
   ARRAY['struggling','improving','new_user'], ARRAY['general_knowledge','gk','history','geography'],
   0.0, 0.7, 20),
  ('course', 'Quant Booster — Adaptive Drills',
   'Daily 20-minute drills to fix weak quant topics.',
   'https://example.com/quant-course', 'EasyQuizzy Plus',
   ARRAY['struggling','improving','at_risk'], ARRAY['quant','math','arithmetic','algebra'],
   0.0, 0.65, 25),
  ('book', 'Master English Comprehension',
   'Build reading speed and grammar accuracy.',
   'https://example.com/english-book', 'WordLab',
   ARRAY['improving','struggling'], ARRAY['english','verbal','reading','grammar'],
   0.0, 0.7, 15),
  ('affiliate', 'Pro Mock-Test Bundle',
   'Full-length mocks with detailed analytics — 30% off.',
   'https://example.com/mocks', 'MockMint',
   ARRAY['high_performer','consistent_learner','premium_candidate'], ARRAY[]::text[],
   0.55, 1.0, 30),
  ('ad', 'Try EasyQuizzy Premium — 7 days free',
   'Unlock unlimited adaptive practice and 1-on-1 battles.',
   '/app/pricing', 'EasyQuizzy',
   ARRAY[]::text[], ARRAY[]::text[],
   0.0, 1.0, 5);