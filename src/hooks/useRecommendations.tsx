import { useAuth } from "@/hooks/useAuth";
import { recommendationsApi } from "@/integrations/api";
import { useEffect, useState } from "react";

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
      try {
        const data = await recommendationsApi.get(kind, limit);
        if (!cancelled) setItems(data ?? []);
      } catch {
        if (!cancelled) setItems([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [user?.id, kind, limit]);

  return { items, loading };
}