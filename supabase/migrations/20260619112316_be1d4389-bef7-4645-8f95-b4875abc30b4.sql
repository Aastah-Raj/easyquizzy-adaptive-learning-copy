CREATE TABLE public.ads_settings (
  tier text PRIMARY KEY,
  ads_enabled boolean NOT NULL DEFAULT true,
  affiliates_enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

GRANT SELECT ON public.ads_settings TO authenticated;
GRANT ALL ON public.ads_settings TO service_role;

ALTER TABLE public.ads_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated can read ads_settings"
  ON public.ads_settings FOR SELECT TO authenticated USING (true);

CREATE POLICY "Admins can insert ads_settings"
  ON public.ads_settings FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can update ads_settings"
  ON public.ads_settings FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can delete ads_settings"
  ON public.ads_settings FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER trg_ads_settings_updated_at
  BEFORE UPDATE ON public.ads_settings
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

INSERT INTO public.ads_settings (tier, ads_enabled, affiliates_enabled) VALUES
  ('free',    true,  true),
  ('premium', false, false),
  ('pro',     false, false)
ON CONFLICT (tier) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_ads_settings_for_user(_user_id uuid)
RETURNS TABLE(tier text, ads_enabled boolean, affiliates_enabled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH t AS (
    SELECT coalesce(ue.tier, 'free') AS tier
    FROM public.user_entitlements ue
    WHERE ue.user_id = _user_id
    UNION ALL SELECT 'free' WHERE NOT EXISTS (
      SELECT 1 FROM public.user_entitlements WHERE user_id = _user_id
    )
    LIMIT 1
  )
  SELECT s.tier, s.ads_enabled, s.affiliates_enabled
  FROM t LEFT JOIN public.ads_settings s ON s.tier = t.tier;
$$;

GRANT EXECUTE ON FUNCTION public.get_ads_settings_for_user(uuid) TO authenticated, service_role;