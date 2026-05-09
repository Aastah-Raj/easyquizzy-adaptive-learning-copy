import { useEffect, useRef, useState } from "react";
import { Navigate, Link } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2, Send, Sparkles, ArrowLeft, BarChart3 } from "lucide-react";
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar,
  XAxis, YAxis, Tooltip, CartesianGrid, Legend,
} from "recharts";
import { toast } from "sonner";

type ChartSpec = { type: "line" | "bar"; title: string; x_key: string; y_keys: string[]; data: any[] };
type Msg = { role: "user" | "assistant"; content: string; charts?: ChartSpec[] };

const SUGGESTIONS = [
  "Give me a product overview",
  "Show DAU for the last 14 days",
  "Which exam topics are most attempted this month?",
  "Question bank coverage by topic",
  "Top 10 users by XP",
  "Daily GK engagement trend",
];

const COLORS = ["hsl(var(--primary))", "hsl(var(--accent))", "hsl(var(--success))"];

export default function AdminInsights() {
  const { isAdmin, loading } = useAuth();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [msgs, busy]);

  if (loading) return <div className="flex min-h-dvh items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
  if (!isAdmin) return <Navigate to="/app" replace />;

  async function send(text: string) {
    if (!text.trim() || busy) return;
    const next: Msg[] = [...msgs, { role: "user", content: text }];
    setMsgs(next);
    setInput("");
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("ai-insights", {
      body: { messages: next.map(m => ({ role: m.role, content: m.content })) },
    });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    setMsgs(m => [...m, { role: "assistant", content: data.reply ?? "", charts: data.charts ?? [] }]);
  }

  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-border bg-background/85 px-4 py-3 backdrop-blur safe-top">
        <Link to="/app" className="rounded-lg p-1.5 hover:bg-muted"><ArrowLeft className="h-4 w-4" /></Link>
        <div className="flex flex-1 items-center gap-2">
          <Sparkles className="h-4 w-4 text-primary" />
          <h1 className="font-semibold">AI Analytics</h1>
        </div>
        <Link to="/admin/generate" className="text-xs text-muted-foreground hover:text-foreground">Generate →</Link>
      </header>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-5">
        {msgs.length === 0 && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
              <BarChart3 className="mx-auto mb-2 h-6 w-6 text-primary" />
              Ask anything about your product. I have read-only access to safe KPIs.
            </div>
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Try</p>
              <div className="grid gap-2">
                {SUGGESTIONS.map(s => (
                  <button key={s} onClick={() => send(s)} className="rounded-xl border border-border bg-card p-3 text-left text-sm shadow-soft transition-colors hover:border-primary/40">
                    {s}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="space-y-4">
          {msgs.map((m, i) => (
            <div key={i} className={m.role === "user" ? "flex justify-end" : ""}>
              <div className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                m.role === "user" ? "bg-primary text-primary-foreground" : "border border-border bg-card shadow-soft"
              }`}>
                {m.content && <p className="whitespace-pre-wrap">{m.content}</p>}
                {m.charts?.map((c, ci) => <ChartView key={ci} spec={c} />)}
              </div>
            </div>
          ))}
          {busy && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Querying KPIs…
            </div>
          )}
        </div>
      </div>

      <form onSubmit={(e) => { e.preventDefault(); send(input); }} className="sticky bottom-0 border-t border-border bg-background/85 p-3 backdrop-blur safe-bottom">
        <div className="flex gap-2">
          <Input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask about retention, topics, users…" disabled={busy} />
          <Button type="submit" disabled={busy || !input.trim()} size="icon"><Send className="h-4 w-4" /></Button>
        </div>
      </form>
    </div>
  );
}

function ChartView({ spec }: { spec: ChartSpec }) {
  const data = spec.data ?? [];
  if (!data.length) return null;
  return (
    <div className="mt-3 rounded-xl border border-border bg-background p-3">
      <p className="mb-2 text-xs font-semibold text-muted-foreground">{spec.title}</p>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          {spec.type === "line" ? (
            <LineChart data={data}>
              <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 3" />
              <XAxis dataKey={spec.x_key} stroke="hsl(var(--muted-foreground))" fontSize={11} />
              <YAxis stroke="hsl(var(--muted-foreground))" fontSize={11} />
              <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              {spec.y_keys.map((k, i) => <Line key={k} type="monotone" dataKey={k} stroke={COLORS[i % COLORS.length]} strokeWidth={2} dot={false} />)}
            </LineChart>
          ) : (
            <BarChart data={data}>
              <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 3" />
              <XAxis dataKey={spec.x_key} stroke="hsl(var(--muted-foreground))" fontSize={11} />
              <YAxis stroke="hsl(var(--muted-foreground))" fontSize={11} />
              <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              {spec.y_keys.map((k, i) => <Bar key={k} dataKey={k} fill={COLORS[i % COLORS.length]} radius={[4, 4, 0, 0]} />)}
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  );
}
