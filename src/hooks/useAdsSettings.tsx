import { useAuth } from "@/hooks/useAuth";
import { useEntitlements } from "@/hooks/useEntitlements";
import { useEffect, useState } from "react";

export interface AdsSettings {
  tier: string;
  ads_enabled: boolean;
  affiliates_enabled: boolean;
}

const DEFAULT: AdsSettings = { tier: "free", ads_enabled: false, affiliates_enabled: false };

export function useAdsSettings() {
  const { user } = useAuth();
  const { ent } = useEntitlements();
  const [settings, setSettings] = useState<AdsSettings>(DEFAULT);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) { setSettings(DEFAULT); setLoading(false); return; }
    // Free users see ads, premium users don't
    setSettings({
      tier: ent.tier,
      ads_enabled: ent.tier === "free",
      affiliates_enabled: true,
    });
    setLoading(false);
  }, [user, ent.tier]);

  return { ...settings, loading };
}