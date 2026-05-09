import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Loader2, BookOpen, Sparkles, Zap } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

const TOPICS = ["Math", "English", "GK", "Science", "Reasoning", "Computer Science"];

const PRESETS = [
  { key: "quick", title: "Quick 10", desc: "10 questions · 5 min", icon: Zap, n: 10, secs: 300 },
  { key: "adaptive", title: "Adaptive 20", desc: "20 questions · 12 min", icon: Sparkles, n: 20, secs: 720 },
  { key: "exam", title: "Mock exam 30", desc: "30 questions · 25 min", icon: BookOpen, n: 30, secs: 1500 },
] as const;

export default function Practice() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [topic, setTopic] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [theta, setTheta] = useState<number | null>(null);

  useEffect(() => {
    if (!user) return;
    supabase
      .from("user_skill_profile")
      .select("theta")
      .eq("user_id", user.id)
      .maybeSingle()
      .then(({ data }) => setTheta(data?.theta != null ? Number(data.theta) : 0));
  }, [user]);

  async function start(preset: typeof PRESETS[number]) {
    setBusy(preset.key);
    try {
      const { data, error } = await supabase.functions.invoke("start-exam", {
        body: {
          exam_type: "general",
          topic,
          num_questions: preset.n,
          duration_seconds: preset.secs,
        },
      });
      if (error) throw error;
      if (!data?.attempt?.id) throw new Error(data?.error ?? "Could not start exam");
      sessionStorage.setItem(`exam:${data.attempt.id}`, JSON.stringify(data));
      navigate(`/app/exam/${data.attempt.id}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not start exam";
      toast.error(msg);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="px-5 pt-8 safe-top">
      <h1 className="text-2xl font-bold">Practice</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Adaptive engine picks questions tuned to your level.
      </p>

      {theta != null && (
        <div className="mt-4 rounded-2xl border border-border bg-card p-4 shadow-soft">
          <p className="text-xs uppercase tracking-wider text-muted-foreground">Current ability (θ)</p>
          <p className="text-2xl font-bold">{theta.toFixed(2)}</p>
          <p className="text-xs text-muted-foreground">
            Range −4 to +4. Higher = stronger.
          </p>
        </div>
      )}

      <h2 className="mt-6 text-sm font-semibold text-muted-foreground">Filter by topic</h2>
      <div className="mt-2 flex flex-wrap gap-2">
        <Chip active={topic === null} onClick={() => setTopic(null)}>All</Chip>
        {TOPICS.map((t) => (
          <Chip key={t} active={topic === t} onClick={() => setTopic(t)}>
            {t}
          </Chip>
        ))}
      </div>

      <h2 className="mt-6 text-sm font-semibold text-muted-foreground">Pick a session</h2>
      <div className="mt-2 grid gap-3">
        {PRESETS.map((p) => (
          <button
            key={p.key}
            disabled={busy !== null}
            onClick={() => start(p)}
            className="flex items-center justify-between rounded-2xl border border-border bg-card p-4 text-left shadow-soft transition-colors hover:border-primary/40 disabled:opacity-60"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-primary text-primary-foreground">
                <p.icon className="h-5 w-5" />
              </div>
              <div>
                <div className="font-semibold">{p.title}</div>
                <div className="text-xs text-muted-foreground">{p.desc}</div>
              </div>
            </div>
            {busy === p.key && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
          </button>
        ))}
      </div>
    </div>
  );
}

function Chip({
  active,
  children,
  onClick,
}: {
  active: boolean;
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "rounded-full border px-3 py-1.5 text-sm font-medium transition-colors",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-card text-foreground hover:border-primary/40",
      )}
    >
      {children}
    </button>
  );
}
