import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { useStats } from "@/hooks/useStats";
import { Brain, Flame, Trophy, ArrowRight, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";

export default function Home() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [name, setName] = useState<string>("");

  useEffect(() => {
    if (!user) return;
    supabase
      .from("profiles")
      .select("display_name, onboarded, ui_mode")
      .eq("id", user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!data) return;
        if (!data.onboarded) {
          navigate("/onboarding", { replace: true });
          return;
        }
        if (data.ui_mode) document.documentElement.dataset.uiMode = data.ui_mode;
        setName(data.display_name ?? "");
      });
  }, [user, navigate]);

  return (
    <div className="px-5 pt-8 safe-top">
      <header className="flex items-center justify-between">
        <div>
          <p className="text-sm text-muted-foreground">Welcome back</p>
          <h1 className="text-2xl font-bold">{name || "Quizzer"} 👋</h1>
        </div>
        <div className="flex items-center gap-1.5 rounded-full bg-accent/15 px-3 py-1.5 text-sm font-semibold text-accent-foreground">
          <Flame className="h-4 w-4 text-accent" /> 0
        </div>
      </header>

      <section className="mt-6 overflow-hidden rounded-2xl bg-gradient-primary p-5 text-primary-foreground shadow-elev">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-wider opacity-80">Today's challenge</p>
            <h2 className="mt-1 text-xl font-bold leading-snug">
              30-min adaptive exam
            </h2>
            <p className="mt-1 text-sm opacity-90">Questions tuned to your level.</p>
          </div>
          <Brain className="h-10 w-10 opacity-90" />
        </div>
        <Button
          variant="secondary"
          className="mt-4 w-full bg-white text-primary hover:bg-white/90"
          onClick={() => navigate("/app/practice")}
        >
          Start exam <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </section>

      <section className="mt-6 grid grid-cols-2 gap-3">
        <Card icon={Trophy} title="Rank" value="—" />
        <Card icon={Brain} title="Mastery" value="—" />
      </section>

      <section className="mt-8">
        <h3 className="mb-3 text-sm font-semibold text-muted-foreground">Quick start</h3>
        <div className="grid gap-2">
          <QuickAction title="Daily GK quiz" desc="5 fresh questions" onClick={() => navigate("/app/gk")} />
          <QuickAction title="Practice by topic" desc="Pick what to drill" onClick={() => navigate("/app/practice")} />
          <QuickAction title="1v1 battle" desc="Live multiplayer" onClick={() => navigate("/app/multiplayer")} />
        </div>
      </section>
    </div>
  );
}

function Card({ icon: Icon, title, value }: { icon: typeof Brain; title: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-soft">
      <Icon className="h-5 w-5 text-primary" />
      <p className="mt-2 text-xs text-muted-foreground">{title}</p>
      <p className="text-xl font-bold">{value}</p>
    </div>
  );
}

function QuickAction({ title, desc, onClick }: { title: string; desc: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="flex items-center justify-between rounded-2xl border border-border bg-card p-4 text-left shadow-soft transition-colors hover:border-primary/40"
    >
      <div>
        <div className="font-semibold">{title}</div>
        <div className="text-xs text-muted-foreground">{desc}</div>
      </div>
      <ArrowRight className="h-4 w-4 text-muted-foreground" />
    </button>
  );
}
