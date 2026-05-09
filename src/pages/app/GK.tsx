import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Loader2, Newspaper, CheckCircle2, XCircle, Sparkles, RefreshCw } from "lucide-react";
import { toast } from "sonner";

type GKQuestion = {
  id: string;
  question: string;
  options: string[];
  correct_index: number;
  explanation: string;
  category: string;
};

type DailySet = {
  id: string;
  set_date: string;
  question_ids: string[];
  brief: string | null;
  categories: string[];
};

export default function GK() {
  const { user, isAdmin } = useAuth();
  const [loading, setLoading] = useState(true);
  const [set, setSet] = useState<DailySet | null>(null);
  const [questions, setQuestions] = useState<GKQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [submitted, setSubmitted] = useState(false);
  const [result, setResult] = useState<{ score: number; total: number; xp_earned: number } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [ingesting, setIngesting] = useState(false);

  async function load() {
    setLoading(true);
    setSubmitted(false);
    setResult(null);
    setAnswers({});

    const { data: sets } = await supabase
      .from("daily_gk_sets")
      .select("*")
      .order("set_date", { ascending: false })
      .limit(1);
    const latest = sets?.[0] ?? null;

    if (!latest) {
      setSet(null);
      setQuestions([]);
      setLoading(false);
      return;
    }
    setSet(latest as DailySet);

    const { data: qs } = await supabase
      .from("gk_questions")
      .select("id, question, options, correct_index, explanation, category")
      .in("id", latest.question_ids);
    setQuestions(((qs ?? []) as any[]).map(q => ({ ...q, options: q.options as string[] })));

    if (user) {
      const { data: prev } = await supabase
        .from("gk_attempts")
        .select("score, total, answers")
        .eq("user_id", user.id)
        .eq("set_id", latest.id)
        .maybeSingle();
      if (prev) {
        setSubmitted(true);
        setResult({ score: prev.score, total: prev.total, xp_earned: 0 });
        const ansMap: Record<string, number> = {};
        for (const a of (prev.answers as any[]) ?? []) ansMap[a.question_id] = a.selected_index;
        setAnswers(ansMap);
      }
    }

    setLoading(false);
  }

  useEffect(() => { load(); }, [user?.id]);

  async function submit() {
    if (!set || submitting) return;
    setSubmitting(true);
    const payload = Object.entries(answers).map(([question_id, selected_index]) => ({ question_id, selected_index }));
    const { data, error } = await supabase.functions.invoke("gk-submit", {
      body: { set_id: set.id, answers: payload },
    });
    setSubmitting(false);
    if (error) { toast.error(error.message); return; }
    setSubmitted(true);
    setResult({ score: data.score, total: data.total, xp_earned: data.xp_earned });
    toast.success(`+${data.xp_earned} XP`);
  }

  async function runIngest() {
    setIngesting(true);
    const { data, error } = await supabase.functions.invoke("gk-ingest", { body: {} });
    setIngesting(false);
    if (error) { toast.error(error.message); return; }
    toast.success(`Ingested ${data?.questions ?? 0} questions`);
    load();
  }

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="px-5 pt-8 pb-32 safe-top">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Daily GK</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {set ? new Date(set.set_date).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" }) : "No quiz yet"}
          </p>
        </div>
        {isAdmin && (
          <Button size="sm" variant="outline" onClick={runIngest} disabled={ingesting}>
            {ingesting ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            <span className="ml-1.5">Ingest</span>
          </Button>
        )}
      </header>

      {!set || questions.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          <Newspaper className="mx-auto mb-2 h-8 w-8 text-muted-foreground" />
          No GK quiz available yet. {isAdmin ? "Tap Ingest above to fetch today's news." : "Check back soon."}
        </div>
      ) : (
        <>
          {set.brief && (
            <section className="mt-5 rounded-2xl bg-gradient-primary p-4 text-primary-foreground shadow-elev">
              <div className="flex items-center gap-2 text-xs uppercase tracking-wider opacity-80">
                <Sparkles className="h-3.5 w-3.5" /> Today's brief
              </div>
              <p className="mt-2 whitespace-pre-line text-sm leading-relaxed opacity-95">{set.brief}</p>
            </section>
          )}

          {result && (
            <div className="mt-5 rounded-2xl border border-border bg-card p-4 text-center shadow-soft">
              <div className="text-xs uppercase tracking-wider text-muted-foreground">Your score</div>
              <div className="mt-1 text-3xl font-bold text-primary">{result.score} / {result.total}</div>
              {result.xp_earned > 0 && <div className="mt-1 text-sm text-accent-foreground">+{result.xp_earned} XP earned</div>}
            </div>
          )}

          <section className="mt-6 space-y-4">
            {questions.map((q, i) => {
              const selected = answers[q.id];
              return (
                <div key={q.id} className="rounded-2xl border border-border bg-card p-4 shadow-soft">
                  <div className="mb-2 flex items-center gap-2 text-xs">
                    <span className="rounded-full bg-muted px-2 py-0.5 font-medium uppercase tracking-wide text-muted-foreground">{q.category}</span>
                    <span className="text-muted-foreground">Q{i + 1}</span>
                  </div>
                  <p className="font-medium leading-snug">{q.question}</p>
                  <div className="mt-3 grid gap-2">
                    {q.options.map((opt, idx) => {
                      const isSel = selected === idx;
                      const isCorrect = submitted && idx === q.correct_index;
                      const isWrong = submitted && isSel && idx !== q.correct_index;
                      return (
                        <button
                          key={idx}
                          disabled={submitted}
                          onClick={() => setAnswers(a => ({ ...a, [q.id]: idx }))}
                          className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-left text-sm transition-colors ${
                            isCorrect ? "border-success bg-success/10" :
                            isWrong ? "border-destructive bg-destructive/10" :
                            isSel ? "border-primary bg-primary/5" :
                            "border-border bg-background hover:border-primary/40"
                          }`}
                        >
                          <span>{opt}</span>
                          {isCorrect && <CheckCircle2 className="h-4 w-4 text-success" />}
                          {isWrong && <XCircle className="h-4 w-4 text-destructive" />}
                        </button>
                      );
                    })}
                  </div>
                  {submitted && q.explanation && (
                    <p className="mt-3 rounded-lg bg-muted/50 p-2.5 text-xs leading-relaxed text-muted-foreground">
                      <span className="font-semibold">Why: </span>{q.explanation}
                    </p>
                  )}
                </div>
              );
            })}
          </section>

          {!submitted && (
            <Button
              className="mt-6 w-full"
              onClick={submit}
              disabled={submitting || Object.keys(answers).length !== questions.length}
            >
              {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Submit ({Object.keys(answers).length}/{questions.length})
            </Button>
          )}
        </>
      )}
    </div>
  );
}
