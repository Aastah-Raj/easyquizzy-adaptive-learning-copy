
-- 1) sim_users
CREATE TABLE public.sim_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text NOT NULL,
  tier text NOT NULL DEFAULT 'free' CHECK (tier IN ('free','premium','pro')),
  target_exam text NOT NULL,
  skill_theta numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.sim_users TO authenticated;
GRANT ALL ON public.sim_users TO service_role;
ALTER TABLE public.sim_users ENABLE ROW LEVEL SECURITY;
CREATE POLICY "sim_users admin read" ON public.sim_users FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(),'admin'));
CREATE POLICY "sim_users admin write" ON public.sim_users FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'admin')) WITH CHECK (public.has_role(auth.uid(),'admin'));

-- 2) sim_attempts
CREATE TABLE public.sim_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sim_user_id uuid NOT NULL REFERENCES public.sim_users(id) ON DELETE CASCADE,
  exam_type text NOT NULL,
  topic text NOT NULL,
  num_questions int NOT NULL,
  correct_count int NOT NULL,
  score int NOT NULL,
  accuracy numeric NOT NULL,
  theta numeric NOT NULL DEFAULT 0,
  submitted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_sim_attempts_user ON public.sim_attempts(sim_user_id);
CREATE INDEX idx_sim_attempts_exam_topic ON public.sim_attempts(exam_type, topic);
GRANT SELECT ON public.sim_attempts TO authenticated;
GRANT ALL ON public.sim_attempts TO service_role;
ALTER TABLE public.sim_attempts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "sim_attempts admin read" ON public.sim_attempts FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(),'admin'));
CREATE POLICY "sim_attempts admin write" ON public.sim_attempts FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'admin')) WITH CHECK (public.has_role(auth.uid(),'admin'));

-- 3) sim_responses
CREATE TABLE public.sim_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id uuid NOT NULL REFERENCES public.sim_attempts(id) ON DELETE CASCADE,
  sim_user_id uuid NOT NULL REFERENCES public.sim_users(id) ON DELETE CASCADE,
  question_id uuid REFERENCES public.question_bank(id) ON DELETE SET NULL,
  is_correct boolean NOT NULL,
  time_ms int NOT NULL DEFAULT 0,
  difficulty int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_sim_responses_attempt ON public.sim_responses(attempt_id);
GRANT SELECT ON public.sim_responses TO authenticated;
GRANT ALL ON public.sim_responses TO service_role;
ALTER TABLE public.sim_responses ENABLE ROW LEVEL SECURITY;
CREATE POLICY "sim_responses admin read" ON public.sim_responses FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(),'admin'));
CREATE POLICY "sim_responses admin write" ON public.sim_responses FOR ALL TO authenticated
  USING (public.has_role(auth.uid(),'admin')) WITH CHECK (public.has_role(auth.uid(),'admin'));

-- 4) Analytics views (admin readable through underlying RLS)
CREATE OR REPLACE VIEW public.sim_kpi_overview AS
SELECT
  (SELECT count(*) FROM public.sim_users)::int  AS total_users,
  (SELECT count(*) FROM public.sim_attempts)::int AS total_attempts,
  (SELECT count(*) FROM public.sim_responses)::int AS total_responses,
  (SELECT round(avg(accuracy)::numeric,3) FROM public.sim_attempts) AS avg_accuracy,
  (SELECT count(*) FROM public.sim_users WHERE tier='free')::int AS free_users,
  (SELECT count(*) FROM public.sim_users WHERE tier='premium')::int AS premium_users,
  (SELECT count(*) FROM public.sim_users WHERE tier='pro')::int AS pro_users;

CREATE OR REPLACE VIEW public.sim_kpi_exam_topics AS
SELECT exam_type, topic,
  count(*)::int AS attempts,
  round(avg(accuracy)::numeric,3) AS avg_accuracy,
  round(avg(score)::numeric,1) AS avg_score
FROM public.sim_attempts
GROUP BY exam_type, topic
ORDER BY exam_type, topic;

CREATE OR REPLACE VIEW public.sim_kpi_cohorts AS
WITH per_user AS (
  SELECT u.id, u.tier,
    coalesce(avg(a.accuracy),0)::numeric AS avg_acc,
    count(a.id)::int AS attempts
  FROM public.sim_users u
  LEFT JOIN public.sim_attempts a ON a.sim_user_id = u.id
  GROUP BY u.id, u.tier
)
SELECT
  CASE
    WHEN attempts = 0 THEN 'new_user'
    WHEN avg_acc >= 0.75 THEN 'high_performer'
    WHEN avg_acc >= 0.55 THEN 'improving'
    WHEN avg_acc >= 0.40 THEN 'consistent_learner'
    ELSE 'struggling'
  END AS cohort,
  tier,
  count(*)::int AS users,
  round(avg(avg_acc)::numeric,3) AS avg_accuracy
FROM per_user
GROUP BY 1,2
ORDER BY 1,2;

GRANT SELECT ON public.sim_kpi_overview, public.sim_kpi_exam_topics, public.sim_kpi_cohorts TO authenticated;
