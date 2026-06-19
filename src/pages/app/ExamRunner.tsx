import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { toast } from "sonner";
import { Loader2, Clock, ChevronLeft, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import ScreenGuard from "@/components/ScreenGuard";

interface Question {
  id: string;
  topic: string;
  difficulty: number;
  question: string;
  options: string[];
}
interface ExamPayload {
  attempt: { id: string; duration_seconds: number; num_questions: number; started_at: string };
  questions: Question[];
}

const STORAGE_KEY = (id: string) => `exam:${id}`;
const ANSWERS_KEY = (id: string) => `exam:${id}:answers`;
const TIMING_KEY = (id: string) => `exam:${id}:timing`;

export default function ExamRunner() {
  const { attemptId = "" } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<ExamPayload | null>(null);
  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number | null>>({});
  const [submitting, setSubmitting] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const questionStart = useRef<number>(Date.now());
  const timing = useRef<Record<string, number>>({});

  // Load payload from sessionStorage (set by Practice.tsx)
  useEffect(() => {
    const raw = sessionStorage.getItem(STORAGE_KEY(attemptId));
    if (!raw) {
      toast.error("Exam session expired. Please restart.");
      navigate("/app/practice", { replace: true });
      return;
    }
    const payload = JSON.parse(raw) as ExamPayload;
    setData(payload);
    const savedAns = sessionStorage.getItem(ANSWERS_KEY(attemptId));
    if (savedAns) setAnswers(JSON.parse(savedAns));
    const savedTime = sessionStorage.getItem(TIMING_KEY(attemptId));
    if (savedTime) timing.current = JSON.parse(savedTime);
    questionStart.current = Date.now();
  }, [attemptId, navigate]);

  // Tick clock
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const startedAt = data ? new Date(data.attempt.started_at).getTime() : 0;
  const remaining = data
    ? Math.max(0, data.attempt.duration_seconds * 1000 - (now - startedAt))
    : 0;

  const submit = async () => {
    if (!data || submitting) return;
    setSubmitting(true);
    // Capture timing for current question
    const cur = data.questions[idx];
    if (cur) {
      timing.current[cur.id] = (timing.current[cur.id] ?? 0) + (Date.now() - questionStart.current);
    }
    const payload = {
      attempt_id: attemptId,
      answers: data.questions.map((q) => ({
        question_id: q.id,
        selected_index: answers[q.id] ?? null,
        time_ms: timing.current[q.id] ?? 0,
      })),
    };
    try {
      const { data: result, error } = await supabase.functions.invoke("submit-exam", {
        body: payload,
      });
      if (error) throw error;
      sessionStorage.removeItem(STORAGE_KEY(attemptId));
      sessionStorage.removeItem(ANSWERS_KEY(attemptId));
      sessionStorage.removeItem(TIMING_KEY(attemptId));
      sessionStorage.setItem(`result:${attemptId}`, JSON.stringify(result));
      navigate(`/app/results/${attemptId}`, { replace: true });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Submit failed";
      toast.error(msg);
      setSubmitting(false);
    }
  };

  // Auto-submit when time runs out
  useEffect(() => {
    if (data && remaining === 0 && !submitting) submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining, data]);

  if (!data) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  const q = data.questions[idx];
  const total = data.questions.length;
  const isLast = idx === total - 1;
  const answered = Object.values(answers).filter((v) => v !== undefined && v !== null).length;
  const mins = Math.floor(remaining / 60000);
  const secs = Math.floor((remaining % 60000) / 1000);

  function goToIndex(nextIdx: number) {
    // Save timing for current question before moving
    timing.current[q.id] = (timing.current[q.id] ?? 0) + (Date.now() - questionStart.current);
    sessionStorage.setItem(TIMING_KEY(attemptId), JSON.stringify(timing.current));
    questionStart.current = Date.now();
    setIdx(nextIdx);
  }

  function selectOption(i: number) {
    const next = { ...answers, [q.id]: i };
    setAnswers(next);
    sessionStorage.setItem(ANSWERS_KEY(attemptId), JSON.stringify(next));
  }

  const guardActive = !!data && !submitting && remaining > 0;
  const handleViolation = useCallback((count: number, why: string) => {
    if (count <= 3) toast.warning(`Screen-capture guard: ${why} (${count}/3)`);
  }, []);

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col bg-background safe-top">
      <ScreenGuard active={guardActive} onViolation={handleViolation} />
      <header className="sticky top-0 z-30 border-b border-border bg-background/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center justify-between">
          <button onClick={() => navigate(-1)} className="text-muted-foreground">
            <ChevronLeft className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-sm font-semibold">
            <Clock className="h-4 w-4 text-primary" />
            {String(mins).padStart(2, "0")}:{String(secs).padStart(2, "0")}
          </div>
          <span className="text-sm font-medium text-muted-foreground">
            {idx + 1}/{total}
          </span>
        </div>
        <Progress value={((idx + 1) / total) * 100} className="mt-3 h-1.5" />
      </header>

      <main className="flex-1 px-5 pb-32 pt-6">
        <div className="mb-3 flex items-center gap-2 text-xs">
          <span className="rounded-full bg-secondary px-2 py-0.5 font-medium text-secondary-foreground">{q.topic}</span>
          <span className="text-muted-foreground">Difficulty {q.difficulty}/5</span>
        </div>
        <h2 className="text-lg font-semibold leading-snug">{q.question}</h2>

        <div className="mt-6 grid gap-2.5">
          {q.options.map((opt, i) => {
            const selected = answers[q.id] === i;
            return (
              <button
                key={i}
                onClick={() => selectOption(i)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-2xl border-2 p-4 text-left transition-all",
                  selected
                    ? "border-primary bg-primary/5 shadow-soft"
                    : "border-border bg-card hover:border-primary/40",
                )}
              >
                <span
                  className={cn(
                    "flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold",
                    selected ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground",
                  )}
                >
                  {String.fromCharCode(65 + i)}
                </span>
                <span className="text-sm">{opt}</span>
              </button>
            );
          })}
        </div>
      </main>

      <footer className="fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-md border-t border-border bg-card/95 p-4 backdrop-blur safe-bottom">
        <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
          <span>Answered {answered}/{total}</span>
          <span>{idx > 0 ? "Tap back to review" : ""}</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="outline"
            disabled={idx === 0}
            onClick={() => goToIndex(idx - 1)}
          >
            Previous
          </Button>
          {isLast ? (
            <Button onClick={submit} disabled={submitting}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Submit
            </Button>
          ) : (
            <Button onClick={() => goToIndex(idx + 1)}>Next</Button>
          )}
        </div>
      </footer>
    </div>
  );
}
