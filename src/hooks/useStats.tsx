import { useEffect, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";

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
    const { data } = await supabase.from("user_stats").select("*").eq("user_id", user.id).maybeSingle();
    setStats((data as UserStats) ?? null);
    setLoading(false);
  };

  useEffect(() => { refresh(); }, [user?.id]);

  return { stats, loading, refresh };
}
