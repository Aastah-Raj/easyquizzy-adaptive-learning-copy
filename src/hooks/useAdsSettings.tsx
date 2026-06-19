import { useEffect, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";

export interface AdsSettings {
  tier: string;
  ads_enabled: boolean;
  affiliates_enabled: boolean;
}

const DEFAULT: AdsSettings = { tier: "free", ads_enabled: false, affiliates_enabled: false };

export function useAdsSettings() {
  const { user } = useAuth();
  const [settings, setSettings] = useState<AdsSettings>(DEFAULT);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) { setSettings(DEFAULT); setLoading(false); return; }
    let cancelled = false;
    (async () => {
      const { data } = await supabase.rpc("get_ads_settings_for_user", { _user_id: user.id });
      const row = Array.isArray(data) ? data[0] : null;
      if (!cancelled) {
        setSettings(row
          ? { tier: row.tier ?? "free", ads_enabled: !!row.ads_enabled, affiliates_enabled: !!row.affiliates_enabled }
          : DEFAULT);
        setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [user]);

  return { ...settings, loading };
}
