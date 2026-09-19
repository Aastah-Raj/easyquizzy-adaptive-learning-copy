import { useAuth } from "@/hooks/useAuth";
import { statsApi } from "@/integrations/api";
import { useEffect, useState } from "react";

export interface UserStats {
  user_id: string;
  xp: number;
  level: number;
  current_streak: number;
  longest_streak: number;
  weekly_xp: number;
  league: string;
  last_active_date: string | null;
}

export function useStats() {
  const { user } = useAuth();
  const [stats, setStats] = useState<UserStats | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = async () => {
    if (!user) { setStats(null); setLoading(false); return; }
    try {
      const data = await statsApi.get();
      setStats(data as UserStats);
    } catch {
      setStats(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { refresh(); }, [user?.id]);

  return { stats, loading, refresh };
}