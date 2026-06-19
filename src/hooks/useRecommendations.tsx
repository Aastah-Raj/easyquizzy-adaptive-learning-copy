import { useEffect, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";

export type RecommendationKind = "ad" | "book" | "course" | "affiliate";

export interface Recommendation {
  id: string;
  kind: RecommendationKind;
  title: string;
  description: string | null;
  image_url: string | null;
  target_url: string;
  vendor: string | null;
  price_cents: number | null;
  currency: string | null;
  score: number;
}

export function useRecommendations(kind?: RecommendationKind, limit = 3) {
  const { user } = useAuth();
  const [items, setItems] = useState<Recommendation[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) { setItems([]); setLoading(false); return; }
    let cancelled = false;
    (async () => {
      setLoading(true);
      const { data, error } = await supabase.rpc("recommend_for_user", {
        _user_id: user.id,
        _kind: kind ?? null,
        _limit: limit,
      });
      if (cancelled) return;
      if (error) { setItems([]); setLoading(false); return; }
      setItems((data ?? []) as Recommendation[]);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [user, kind, limit]);

  return { items, loading };
}
