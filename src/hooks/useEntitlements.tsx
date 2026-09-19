import { useAuth } from "@/hooks/useAuth";
import { statsApi } from "@/integrations/api";
import { useEffect, useState } from "react";

export interface Entitlements {
  tier: "free" | "premium" | "pro" | "elite";
  exam_passes: string[];
  ai_credits: number;
  streak_freezes: number;
  premium_until: string | null;
}

const DEFAULT: Entitlements = {
  tier: "free", exam_passes: [], ai_credits: 0, streak_freezes: 0, premium_until: null,
};

export function useEntitlements() {
  const { user } = useAuth();
  const [ent, setEnt] = useState<Entitlements>(DEFAULT);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) { setEnt(DEFAULT); setLoading(false); return; }
    let cancelled = false;
    (async () => {
      try {
        const data = await statsApi.getEntitlements();
        if (!cancelled) {
          setEnt(data ? { ...DEFAULT, ...data } : DEFAULT);
        }
      } catch {
        if (!cancelled) setEnt(DEFAULT);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [user?.id]);

  const isPremium = ent.tier === "premium" || ent.tier === "pro" || ent.tier === "elite";
  const isPro = ent.tier === "pro" || ent.tier === "elite";
  const hasPass = (code: string) => ent.exam_passes.includes(code);

  return { ent, loading, isPremium, isPro, hasPass };
}