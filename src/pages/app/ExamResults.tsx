import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Check, X, Loader2, Trophy, Brain } from "lucide-react";
import { cn } from "@/lib/utils";
import { ResultsAffiliateSlot } from "@/components/ads/AdSlot";

interface Review {
  question_id: string;
  question: string;
  options: string[];
  correct_index: number;
  selected_index: number | null;
  is_correct: boolean;
  explanation: string | null;
  topic: string;
  difficulty: number;
}
interface TopicRow {
  topic: string;
  correct: number;
  total: number;
  accuracy: number;
  mastery_theta: number | null;
}
interface ResultPayload {
  attempt: { id: string; score: number; total: number; accuracy: number; theta: number; avg_time_ms: number };
  review: Review[];
  topicBreakdown: TopicRow[];
  skill: { theta: number; attempts: number; accuracy: number };
  gamification?: { xp_earned: number; new_badges: string[]; stats?: { current_streak: number; level: number } };
}

export default function ExamResults() {
  const { attemptId = "" } = useParams();
  const [data, setData] = useState<ResultPayload | null>(null);

  useEffect(() => {
    const raw = sessionStorage.getItem(`result:${attemptId}`);
    if (raw) setData(JSON.parse(raw));
  }, [attemptId]);

  if (!data) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  const { attempt, review, topicBreakdown, skill } = data;
  const pct = Math.round((attempt.accuracy ?? 0) * 100);
  const scoreColor = pct >= 80 ? "text-success" : pct >= 50 ? "text-accent" : "text-destructive";

  return (
    <div className="mx-auto min-h-dvh w-full max-w-md bg-background pb-24 safe-top">
      <header className="bg-gradient-hero px-6 pb-10 pt-8 text-primary-foreground">
        <div className="flex items-center gap-2 text-sm opacity-80">
          <Trophy className="h-4 w-4" /> Results
        </div>
        <h1 className="mt-2 text-3xl font-bold">
          {attempt.score}/{attempt.total}
        </h1>
        <p className="mt-1 text-sm opacity-90">{pct}% correct</p>
        {data.gamification && data.gamification.xp_earned > 0 && (
          <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-sm font-semibold backdrop-blur-sm">
            ⚡ +{data.gamification.xp_earned} XP
            {data.gamification.new_badges.length > 0 && (
              <span className="ml-2">🏅 {data.gamification.new_badges.length} new badge{data.gamification.new_badges.length > 1 ? "s" : ""}!</span>
            )}
          </div>
        )}
        <div className="mt-4 grid grid-cols-2 gap-3">
          <Stat label="Ability θ" value={Number(skill.theta).toFixed(2)} />
          <Stat label="Avg time" value={`${Math.round((attempt.avg_time_ms ?? 0) / 1000)}s`} />
        </div>
      </header>

      <section className="px-5 pt-6">
        <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Topic breakdown</h2>
        <div className="grid gap-2">
          {topicBreakdown.map((t) => (
            <div key={t.topic} className="rounded-2xl border border-border bg-card p-3 shadow-soft">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-semibold">{t.topic}</div>
                  <div className="text-xs text-muted-foreground">
                    {t.correct}/{t.total} correct
                    {t.mastery_theta != null && ` · θ ${Number(t.mastery_theta).toFixed(2)}`}
                  </div>
                </div>
                <span className={cn("text-lg font-bold", t.accuracy >= 0.8 ? "text-success" : t.accuracy >= 0.5 ? "text-accent" : "text-destructive")}>
                  {Math.round(t.accuracy * 100)}%
                </span>
              </div>
              <Progress value={t.accuracy * 100} className="mt-2 h-1.5" />
            </div>
          ))}
        </div>
      </section>

      <ResultsAffiliateSlot />

      <section className="px-5 pt-6">
        <h2 className="mb-3 text-sm font-semibold text-muted-foreground">Review answers</h2>
        <div className="grid gap-3">
          {review.map((r, i) => (
            <article key={r.question_id} className="rounded-2xl border border-border bg-card p-4 shadow-soft">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold text-muted-foreground">Q{i + 1} · {r.topic}</span>
                {r.is_correct ? (
                  <span className="flex items-center gap-1 text-success">
                    <Check className="h-3.5 w-3.5" /> Correct
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-destructive">
                    <X className="h-3.5 w-3.5" /> Incorrect
                  </span>
                )}
              </div>
              <p className="text-sm font-medium leading-snug">{r.question}</p>
              <ul className="mt-3 grid gap-1.5">
                {r.options.map((opt, oi) => {
                  const isCorrect = oi === r.correct_index;
                  const isPicked = oi === r.selected_index;
                  return (
                    <li
                      key={oi}
                      className={cn(
                        "rounded-xl border px-3 py-2 text-sm",
                        isCorrect && "border-success/40 bg-success/10 text-success-foreground",
                        !isCorrect && isPicked && "border-destructive/40 bg-destructive/10",
                        !isCorrect && !isPicked && "border-border bg-background",
                      )}
                    >
                      <span className="mr-2 font-semibold">{String.fromCharCode(65 + oi)}.</span>
                      {opt}
                    </li>
                  );
                })}
              </ul>
              {r.explanation && (
                <p className="mt-3 rounded-xl bg-secondary p-3 text-xs text-secondary-foreground">
                  <Brain className="mr-1 inline h-3.5 w-3.5" /> {r.explanation}
                </p>
              )}
            </article>
          ))}
        </div>
      </section>

      <div className="px-5 pt-6">
        <Button asChild size="lg" className="w-full">
          <Link to="/app/practice">Practice again</Link>
        </Button>
        <Button asChild variant="outline" size="lg" className="mt-2 w-full">
          <Link to="/app">Back to home</Link>
        </Button>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-white/15 p-3 backdrop-blur">
      <p className="text-xs uppercase tracking-wider opacity-80">{label}</p>
      <p className="text-lg font-bold">{value}</p>
    </div>
  );
}
