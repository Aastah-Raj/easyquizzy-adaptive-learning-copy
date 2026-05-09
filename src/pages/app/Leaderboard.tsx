import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Trophy, Flame } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";

interface Row {
  user_id: string;
  xp: number;
  weekly_xp: number;
  league: string;
  level: number;
  current_streak: number;
  display_name?: string | null;
  avatar_url?: string | null;
}

const LEAGUES = ["bronze", "silver", "gold", "platinum", "diamond"] as const;

export default function Leaderboard() {
  const { user } = useAuth();
  const [scope, setScope] = useState<"weekly" | "all">("weekly");
  const [rows, setRows] = useState<Row[]>([]);
  const [myLeague, setMyLeague] = useState<string>("bronze");

  useEffect(() => {
    (async () => {
      if (!user) return;
      const { data: me } = await supabase.from("user_stats").select("league").eq("user_id", user.id).maybeSingle();
      setMyLeague(me?.league ?? "bronze");
    })();
  }, [user]);

  useEffect(() => {
    (async () => {
      const orderCol = scope === "weekly" ? "weekly_xp" : "xp";
      const { data: stats } = await supabase
        .from("user_stats")
        .select("user_id, xp, weekly_xp, league, level, current_streak")
        .eq("league", myLeague)
        .order(orderCol, { ascending: false })
        .limit(50);
      const ids = (stats ?? []).map((s) => s.user_id);
      const { data: profiles } = ids.length
        ? await supabase.from("profiles").select("id, display_name, avatar_url").in("id", ids)
        : { data: [] as any[] };
      const pmap = new Map((profiles ?? []).map((p: any) => [p.id, p]));
      setRows((stats ?? []).map((s: any) => ({
        ...s,
        display_name: pmap.get(s.user_id)?.display_name,
        avatar_url: pmap.get(s.user_id)?.avatar_url,
      })));
    })();
  }, [scope, myLeague]);

  return (
    <div className="px-5 pt-8 safe-top pb-24">
      <header className="mb-4">
        <h1 className="text-2xl font-bold flex items-center gap-2"><Trophy className="text-primary" /> Leaderboard</h1>
        <p className="text-sm text-muted-foreground">Compete in your league. Top 10 promote weekly.</p>
      </header>

      <div className="mb-4 flex gap-2 overflow-x-auto">
        {LEAGUES.map((l) => (
          <button
            key={l}
            onClick={() => setMyLeague(l)}
            className={`rounded-full px-3 py-1.5 text-xs font-semibold capitalize transition-colors ${
              myLeague === l ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
            }`}
          >
            {l}
          </button>
        ))}
      </div>

      <Tabs value={scope} onValueChange={(v) => setScope(v as any)}>
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="weekly">This week</TabsTrigger>
          <TabsTrigger value="all">All-time</TabsTrigger>
        </TabsList>
        <TabsContent value={scope} className="mt-4 space-y-2">
          {rows.length === 0 && <p className="text-sm text-muted-foreground text-center py-8">No quizzers in this league yet.</p>}
          {rows.map((r, i) => {
            const value = scope === "weekly" ? r.weekly_xp : r.xp;
            const isMe = r.user_id === user?.id;
            return (
              <div
                key={r.user_id}
                className={`flex items-center gap-3 rounded-2xl border p-3 ${
                  isMe ? "border-primary bg-primary/5" : "border-border bg-card"
                }`}
              >
                <div className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold ${
                  i === 0 ? "bg-yellow-500/20 text-yellow-600" :
                  i === 1 ? "bg-gray-400/20 text-gray-600" :
                  i === 2 ? "bg-orange-500/20 text-orange-600" :
                  "bg-muted text-muted-foreground"
                }`}>{i + 1}</div>
                {r.avatar_url ? (
                  <img src={r.avatar_url} alt="" className="h-9 w-9 rounded-full object-cover" />
                ) : (
                  <div className="h-9 w-9 rounded-full bg-gradient-primary" />
                )}
                <div className="flex-1 min-w-0">
                  <div className="font-medium truncate">{r.display_name || "Anonymous"}{isMe && " (you)"}</div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span>Lvl {r.level}</span>
                    <span className="flex items-center gap-0.5"><Flame size={11} />{r.current_streak}</span>
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-bold">{value.toLocaleString()}</div>
                  <div className="text-xs text-muted-foreground">XP</div>
                </div>
              </div>
            );
          })}
        </TabsContent>
      </Tabs>
    </div>
  );
}
