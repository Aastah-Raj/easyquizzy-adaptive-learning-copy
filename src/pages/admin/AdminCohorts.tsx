import { useEffect, useState } from "react";
import { Navigate, Link } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Loader2, ArrowLeft, Users, RefreshCw, CheckCircle2, Target, TrendingUp } from "lucide-react";
import { toast } from "sonner";

type Metric = {
  label: string;
  users: number;
  completion_rate: number;
  median_score: number;
  retention_7d: number;
};

const LABELS: Record<string, { name: string; tone: string }> = {
  high_performer: { name: "High Performer", tone: "bg-emerald-500/15 text-emerald-500" },
  consistent_learner: { name: "Consistent Learner", tone: "bg-blue-500/15 text-blue-500" },
  improving: { name: "Improving", tone: "bg-sky-500/15 text-sky-500" },
  premium_candidate: { name: "Premium Candidate", tone: "bg-violet-500/15 text-violet-500" },
  struggling: { name: "Struggling", tone: "bg-amber-500/15 text-amber-500" },
  at_risk: { name: "At Risk", tone: "bg-orange-500/15 text-orange-500" },
  dormant: { name: "Dormant", tone: "bg-rose-500/15 text-rose-500" },
  new_user: { name: "New User", tone: "bg-muted text-muted-foreground" },
};

export default function AdminCohorts() {
  const { isAdmin, loading } = useAuth();
  const [metrics, setMetrics] = useState<Metric[]>([]);
  const [busy, setBusy] = useState(false);
  const [fetching, setFetching] = useState(true);

  const load = async (recompute = false) => {
    setFetching(true);
    const { data, error } = await supabase.functions.invoke(
      `cohort-label${recompute ? "" : "?metrics=1"}`,
      { body: {} },
    );
    setFetching(false);
    if (error) { toast.error(error.message); return; }
    setMetrics((data?.metrics ?? []) as Metric[]);
  };

  useEffect(() => { if (isAdmin) load(false); }, [isAdmin]);

  if (loading) return <div className="flex min-h-dvh items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
  if (!isAdmin) return <Navigate to="/app" replace />;

  const runLabeler = async () => {
    setBusy(true);
    await load(true);
    setBusy(false);
    toast.success("Cohorts recomputed");
  };

  const total = metrics.reduce((s, r) => s + r.users, 0);

  return (
    <div className="mx-auto min-h-dvh max-w-3xl px-4 pb-10">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-border bg-background/85 py-3 backdrop-blur safe-top">
        <Link to="/app" className="rounded-lg p-1.5 hover:bg-muted"><ArrowLeft className="h-4 w-4" /></Link>
        <div className="flex flex-1 items-center gap-2">
          <Users className="h-4 w-4 text-primary" />
          <h1 className="font-semibold">Cohort Dashboard</h1>
        </div>
        <Button size="sm" onClick={runLabeler} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          <span className="ml-2">Recompute</span>
        </Button>
      </header>

      <div className="mt-5 space-y-3">
        {fetching ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : metrics.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            No cohorts yet. Tap <strong>Recompute</strong> to run the labeler.
          </div>
        ) : (
          metrics.map((r) => {
            const meta = LABELS[r.label] ?? { name: r.label, tone: "bg-muted text-muted-foreground" };
            const pct = total > 0 ? Math.round((r.users / total) * 100) : 0;
            return (
              <div key={r.label} className="rounded-2xl border border-border bg-card p-4 shadow-soft">
                <div className="flex items-center justify-between">
                  <span className={`rounded-full px-3 py-1 text-xs font-medium ${meta.tone}`}>{meta.name}</span>
                  <span className="text-sm text-muted-foreground">{r.users} users · {pct}%</span>
                </div>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
                  <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                </div>
                <div className="mt-4 grid grid-cols-3 gap-3 text-center">
                  <Stat icon={<CheckCircle2 className="h-3.5 w-3.5" />} label="Completion" value={`${r.completion_rate}%`} />
                  <Stat icon={<Target className="h-3.5 w-3.5" />} label="Median Score" value={`${r.median_score}`} />
                  <Stat icon={<TrendingUp className="h-3.5 w-3.5" />} label="7-d Retention" value={`${r.retention_7d}%`} />
                </div>
              </div>
            );
          })
        )}
        {total > 0 && (
          <p className="pt-2 text-center text-xs text-muted-foreground">Total labeled: {total}</p>
        )}
      </div>
    </div>
  );
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-xl bg-muted/40 p-2">
      <div className="flex items-center justify-center gap-1 text-[10px] uppercase tracking-wider text-muted-foreground">
        {icon}{label}
      </div>
      <div className="mt-0.5 text-sm font-semibold">{value}</div>
    </div>
  );
}
