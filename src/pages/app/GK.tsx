import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { gkApi } from "@/integrations/api";
import { CheckCircle2, Loader2, Newspaper, Sparkles, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

// correct_index / explanation are NOT sent before you submit (so nobody can read the answers from
// the network tab). They arrive in the submit response (or with the questions if you already played).
type GKQuestion = {
  id: string;
  question: string;
  options: string[];
  correct_index?: number;
  explanation?: string | null;
  category: string;
};

type ReviewItem = { question_id: string; correct_index: number; explanation: string | null };
type NewBadge = { code: string; name: string; description?: string; icon?: string };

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

  async function load() {
    setLoading(true);
    setSubmitted(false);
    setResult(null);
    setAnswers({});
    try {
      const data = await gkApi.getToday();
      setSet(data.set ?? null);
      setQuestions(data.questions ?? []);
      if (data.previous_attempt) {
        setSubmitted(true);
        setResult({ score: data.previous_attempt.score, total: data.previous_attempt.total, xp_earned: 0 });
        const ansMap: Record<string, number> = {};
        for (const a of data.previous_attempt.answers ?? []) ansMap[a.question_id] = a.selected_index;
        setAnswers(ansMap);
      }
    } catch {
      setSet(null);
      setQuestions([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, [user?.id]);

  async function submit() {
    if (!set || submitting) return;
    setSubmitting(true);
    const payload = Object.entries(answers).map(([question_id, selected_index]) => ({ question_id, selected_index }));
    try {
      const data = await gkApi.submit(set.id, payload);
      setSubmitted(true);
      setResult({ score: data.score, total: data.total, xp_earned: data.xp_earned });

      // the server sends the correct answers + explanations here, after the answers are locked in
      const rv: Record<string, ReviewItem> = {};
      for (const r of (data.review ?? []) as ReviewItem[]) rv[r.question_id] = r;
      setQuestions(qs => qs.map(q => (rv[q.id] ? { ...q, correct_index: rv[q.id].correct_index, explanation: rv[q.id].explanation } : q)));

      toast.success(`+${data.xp_earned} XP`);
      ((data.new_badges ?? []) as NewBadge[]).forEach(b => toast.success(`${b.icon ?? "🏅"} New badge: ${b.name}`));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Submit failed";
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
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
      </header>

      {!set || questions.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          <Newspaper className="mx-auto mb-2 h-8 w-8 text-muted-foreground" />
          No GK quiz available yet. Check back soon.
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
                      const known = submitted && q.correct_index !== undefined;
                      const isCorrect = known && idx === q.correct_index;
                      const isWrong = known && isSel && idx !== q.correct_index;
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