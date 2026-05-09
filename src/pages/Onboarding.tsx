import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

const EXAMS = [
  "UPSC", "SSC", "Banking", "CAT", "GRE", "GMAT",
  "JEE", "NEET", "Coding interviews", "General GK",
];

const MODES = [
  { value: "standard", title: "Standard", desc: "Clean, professional UI." },
  { value: "gamified", title: "Gamified", desc: "Streaks, XP, vivid colors." },
] as const;

export default function Onboarding() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [exams, setExams] = useState<string[]>([]);
  const [uiMode, setUiMode] = useState<"standard" | "gamified">("standard");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!loading && !user) navigate("/auth", { replace: true });
  }, [loading, user, navigate]);

  function toggleExam(e: string) {
    setExams((prev) => (prev.includes(e) ? prev.filter((x) => x !== e) : [...prev, e]));
  }

  async function finish() {
    if (!user) return;
    setBusy(true);
    const { error } = await supabase
      .from("profiles")
      .update({ target_exams: exams, ui_mode: uiMode, onboarded: true })
      .eq("id", user.id);
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    document.documentElement.dataset.uiMode = uiMode;
    toast.success("You're all set!");
    navigate("/app", { replace: true });
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-6 py-8 safe-top">
      <div className="mb-6 flex items-center gap-2">
        {[0, 1].map((i) => (
          <div
            key={i}
            className={cn(
              "h-1.5 flex-1 rounded-full transition-colors",
              i <= step ? "bg-primary" : "bg-muted",
            )}
          />
        ))}
      </div>

      {step === 0 && (
        <>
          <h1 className="text-2xl font-bold">What are you preparing for?</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Pick all that apply — you can change this later.
          </p>
          <div className="mt-6 grid grid-cols-2 gap-3">
            {EXAMS.map((e) => {
              const active = exams.includes(e);
              return (
                <button
                  key={e}
                  type="button"
                  onClick={() => toggleExam(e)}
                  className={cn(
                    "rounded-2xl border-2 p-4 text-left text-sm font-medium transition-all",
                    active
                      ? "border-primary bg-primary/5 text-primary shadow-soft"
                      : "border-border bg-card text-foreground hover:border-primary/40",
                  )}
                >
                  {e}
                </button>
              );
            })}
          </div>
          <div className="mt-auto pt-8">
            <Button
              size="lg"
              className="w-full"
              onClick={() => setStep(1)}
              disabled={exams.length === 0}
            >
              Continue
            </Button>
          </div>
        </>
      )}

      {step === 1 && (
        <>
          <h1 className="text-2xl font-bold">Pick your vibe</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Two looks — same powerful engine.
          </p>
          <div className="mt-6 grid gap-3">
            {MODES.map((m) => {
              const active = uiMode === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => setUiMode(m.value)}
                  className={cn(
                    "rounded-2xl border-2 p-5 text-left transition-all",
                    active
                      ? "border-primary bg-primary/5 shadow-soft"
                      : "border-border bg-card hover:border-primary/40",
                  )}
                >
                  <div className="font-semibold">{m.title}</div>
                  <div className="text-sm text-muted-foreground">{m.desc}</div>
                </button>
              );
            })}
          </div>
          <div className="mt-auto grid grid-cols-2 gap-2 pt-8">
            <Button variant="outline" size="lg" onClick={() => setStep(0)}>
              Back
            </Button>
            <Button size="lg" onClick={finish} disabled={busy}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Finish
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
