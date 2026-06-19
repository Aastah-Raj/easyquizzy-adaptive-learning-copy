import { useEffect, useMemo, useState } from "react";
import { Navigate, Link } from "react-router-dom";
import { format, subDays } from "date-fns";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  Loader2, ArrowLeft, Users, RefreshCw, CheckCircle2, Target, TrendingUp,
  CalendarIcon, Search, X,
} from "lucide-react";
import { toast } from "sonner";
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend,
} from "recharts";

type Metric = {
  label: string;
  users: number;
  completion_rate: number;
  median_score: number;
  retention_7d: number;
};

type TrendRow = {
  day: string;
  label: string;
  completion_rate: number;
  median_score: number;
  retention_7d: number;
};

const LABELS: Record<string, { name: string; tone: string; color: string }> = {
  high_performer:     { name: "High Performer",     tone: "bg-emerald-500/15 text-emerald-500", color: "hsl(152 76% 44%)" },
  consistent_learner: { name: "Consistent Learner", tone: "bg-blue-500/15 text-blue-500",       color: "hsl(217 91% 60%)" },
  improving:          { name: "Improving",          tone: "bg-sky-500/15 text-sky-500",         color: "hsl(199 89% 55%)" },
  premium_candidate:  { name: "Premium Candidate",  tone: "bg-violet-500/15 text-violet-500",   color: "hsl(258 90% 66%)" },
  struggling:         { name: "Struggling",         tone: "bg-amber-500/15 text-amber-500",     color: "hsl(38 92% 50%)" },
  at_risk:            { name: "At Risk",            tone: "bg-orange-500/15 text-orange-500",   color: "hsl(24 95% 53%)" },
  dormant:            { name: "Dormant",            tone: "bg-rose-500/15 text-rose-500",       color: "hsl(347 87% 60%)" },
  new_user:           { name: "New User",           tone: "bg-muted text-muted-foreground",     color: "hsl(220 9% 60%)" },
};

export default function AdminCohorts() {
  const { isAdmin, loading } = useAuth();
  const [metrics, setMetrics] = useState<Metric[]>([]);
  const [trends, setTrends] = useState<TrendRow[]>([]);
  const [examTypes, setExamTypes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [fetching, setFetching] = useState(true);

  // Filters
  const [from, setFrom] = useState<Date | undefined>(subDays(new Date(), 14));
  const [to, setTo] = useState<Date | undefined>(new Date());
  const [platform, setPlatform] = useState<string>("all");
  const [difficulty, setDifficulty] = useState<string>("all");
  const [tier, setTier] = useState<string>("all");
  const [search, setSearch] = useState("");

  const load = async (recompute = false) => {
    setFetching(true);
    const body = {
      _from: from?.toISOString(),
      _to: to?.toISOString(),
      _exam_type: platform === "all" ? null : platform,
      _difficulty: difficulty === "all" ? null : difficulty,
      _tier: tier === "all" ? null : tier,
    };
    const { data, error } = await supabase.functions.invoke(
      `cohort-label${recompute ? "" : "?metrics=1"}`,
      { body },
    );
    setFetching(false);
    if (error) { toast.error(error.message); return; }
    setMetrics((data?.metrics ?? []) as Metric[]);
    setTrends((data?.trends ?? []) as TrendRow[]);
    setExamTypes(((data?.exam_types ?? []) as { exam_type: string }[]).map(e => e.exam_type));
  };

  useEffect(() => { if (isAdmin) load(false); }, [isAdmin, from, to, platform, difficulty, tier]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return metrics;
    return metrics.filter(m =>
      m.label.toLowerCase().includes(q) ||
      (LABELS[m.label]?.name.toLowerCase().includes(q) ?? false),
    );
  }, [metrics, search]);

  // Pivot trends → [{ day, [label]: value }] per metric
  const visibleLabels = useMemo(() => new Set(filtered.map(f => f.label)), [filtered]);
  const buildSeries = (key: "completion_rate" | "median_score" | "retention_7d") => {
    const byDay: Record<string, Record<string, number | string>> = {};
    trends.forEach(t => {
      if (!visibleLabels.has(t.label)) return;
      const day = t.day.slice(5); // MM-DD
      byDay[day] ??= { day };
      byDay[day][t.label] = Number(t[key]);
    });
    return Object.values(byDay).sort((a: any, b: any) => (a.day > b.day ? 1 : -1));
  };

  if (loading) return <div className="flex min-h-dvh items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
  if (!isAdmin) return <Navigate to="/app" replace />;

  const runLabeler = async () => {
    setBusy(true);
    await load(true);
    setBusy(false);
    toast.success("Cohorts recomputed");
  };

  const resetFilters = () => {
    setFrom(subDays(new Date(), 14));
    setTo(new Date());
    setPlatform("all");
    setDifficulty("all");
    setTier("all");
    setSearch("");
  };

  const total = filtered.reduce((s, r) => s + r.users, 0);
  const hasActiveFilter =
    platform !== "all" || difficulty !== "all" || tier !== "all" || search.trim().length > 0;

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
          <span className="ml-2 hidden sm:inline">Recompute</span>
        </Button>
      </header>

      {/* Filter bar */}
      <div className="mt-4 space-y-3 rounded-2xl border border-border bg-card p-3 shadow-soft">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search cohort…"
            className="pl-9"
          />
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <DateField label="From" value={from} onChange={setFrom} />
          <DateField label="To" value={to} onChange={setTo} />

          <Select value={platform} onValueChange={setPlatform}>
            <SelectTrigger><SelectValue placeholder="Platform" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All platforms</SelectItem>
              {examTypes.map(et => <SelectItem key={et} value={et}>{et}</SelectItem>)}
            </SelectContent>
          </Select>

          <Select value={difficulty} onValueChange={setDifficulty}>
            <SelectTrigger><SelectValue placeholder="Difficulty" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All difficulty</SelectItem>
              <SelectItem value="easy">Easy (≥70%)</SelectItem>
              <SelectItem value="medium">Medium (40–70%)</SelectItem>
              <SelectItem value="hard">Hard (&lt;40%)</SelectItem>
            </SelectContent>
          </Select>

          <Select value={tier} onValueChange={setTier}>
            <SelectTrigger><SelectValue placeholder="Subscription" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All subscriptions</SelectItem>
              <SelectItem value="free">Free</SelectItem>
              <SelectItem value="premium">Premium</SelectItem>
              <SelectItem value="pro">Pro</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {hasActiveFilter && (
          <button
            onClick={resetFilters}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <X className="h-3 w-3" /> Clear filters
          </button>
        )}
      </div>

      {/* Trend charts */}
      {!fetching && filtered.length > 0 && trends.length > 0 && (
        <div className="mt-4 space-y-3">
          <TrendCard title="Completion rate (%)" data={buildSeries("completion_rate")} labels={[...visibleLabels]} suffix="%" />
          <TrendCard title="Median score" data={buildSeries("median_score")} labels={[...visibleLabels]} />
          <TrendCard title="7-day retention (%)" data={buildSeries("retention_7d")} labels={[...visibleLabels]} suffix="%" />
        </div>
      )}

      <div className="mt-4 space-y-3">
        {fetching ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            No cohorts match these filters.
          </div>
        ) : (
          filtered.map((r) => {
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
          <p className="pt-2 text-center text-xs text-muted-foreground">Total in view: {total} users</p>
        )}
      </div>
    </div>
  );
}

function DateField({ label, value, onChange }: { label: string; value?: Date; onChange: (d?: Date) => void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className={cn("justify-start text-left font-normal", !value && "text-muted-foreground")}
        >
          <CalendarIcon className="mr-2 h-4 w-4" />
          {value ? format(value, "MMM d") : <span>{label}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar mode="single" selected={value} onSelect={onChange} initialFocus className={cn("p-3 pointer-events-auto")} />
      </PopoverContent>
    </Popover>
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

function TrendCard({ title, data, labels, suffix = "" }: {
  title: string;
  data: any[];
  labels: string[];
  suffix?: string;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
      <p className="mb-2 text-xs font-semibold text-muted-foreground">{title}</p>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data}>
            <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 3" />
            <XAxis dataKey="day" stroke="hsl(var(--muted-foreground))" fontSize={11} />
            <YAxis stroke="hsl(var(--muted-foreground))" fontSize={11} tickFormatter={(v) => `${v}${suffix}`} />
            <Tooltip
              contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }}
              formatter={(v: any) => `${v}${suffix}`}
            />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            {labels.map((lab) => {
              const meta = LABELS[lab];
              return (
                <Line
                  key={lab}
                  type="monotone"
                  dataKey={lab}
                  name={meta?.name ?? lab}
                  stroke={meta?.color ?? "hsl(var(--primary))"}
                  strokeWidth={2}
                  dot={false}
                />
              );
            })}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
