import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { quizApi } from "@/integrations/api";
import { cn } from "@/lib/utils";
import { ChevronLeft, Clock, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";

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

// Backend se UTC string aati hai bina 'Z' suffix ke, isliye explicitly UTC mein parse karo
function parseUtc(dateStr: string): number {
  // Agar already 'Z' ya timezone offset hai toh as-is parse karo
  if (/Z$|[+-]\d{2}:?\d{2}$/.test(dateStr)) {
    return new Date(dateStr).getTime();
  }
  // Warna 'Z' add karke UTC treat karo
  return new Date(dateStr + "Z").getTime();
}

export default function ExamRunner() {
  const { attemptId = "" } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<ExamPayload | null>(null);
  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number | null>>({});
  const [submitting, setSubmitting] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [clientStartedAt] = useState(() => Date.now()); // fallback: jab page load hua
  const questionStart = useRef<number>(Date.now());
  const timing = useRef<Record<string, number>>({});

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

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // started_at ko sahi tarah parse karo. Agar parsing galat/bahut purani nikle (clock skew/timezone issue),
  // toh client-side load time ko fallback ki tarah use karo taaki timer turant 0 na ho jaaye.
  const startedAt = (() => {
    if (!data) return clientStartedAt;
    const parsed = parseUtc(data.attempt.started_at);
    const diff = Math.abs(Date.now() - parsed);
    // Agar parsed time se 5 second se zyada ka farak laga (future ya bahut purana), toh fallback use karo
    if (!Number.isFinite(parsed) || diff > data.attempt.duration_seconds * 1000) {
      return clientStartedAt;
    }
    return parsed;
  })();

  const remaining = data ? Math.max(0, data.attempt.duration_seconds * 1000 - (now - startedAt)) : 0;
  const hasTimerStarted = data ? (now - startedAt) > 1000 : false; // pehla second guard

  const submit = async () => {
    if (!data || submitting) return;
    setSubmitting(true);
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
      const result = await quizApi.submit(attemptId, payload.answers);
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

  useEffect(() => {
    // Sirf tab auto-submit karo jab timer actually shuru ho chuka ho (hasTimerStarted),
    // taaki galat/jaldi 0 ho jaane wale remaining se turant submit na ho
    if (data && hasTimerStarted && remaining === 0 && !submitting) submit();
  }, [remaining, data, hasTimerStarted]);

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

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col bg-background safe-top">
      <header className="sticky top-0 z-30 border-b border-border bg-background/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center justify-between">
          <button onClick={() => navigate(-1)} className="text-muted-foreground">
            <ChevronLeft className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-sm font-semibold">
            <Clock className="h-4 w-4 text-primary" />
            {String(mins).padStart(2, "0")}:{String(secs).padStart(2, "0")}
          </div>
          <span className="text-sm font-medium text-muted-foreground">{idx + 1}/{total}</span>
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
                  selected ? "border-primary bg-primary/5 shadow-soft" : "border-border bg-card hover:border-primary/40",
                )}
              >
                <span className={cn(
                  "flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold",
                  selected ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground",
                )}>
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
          <Button variant="outline" disabled={idx === 0} onClick={() => goToIndex(idx - 1)}>Previous</Button>
          {isLast ? (
            <Button onClick={submit} disabled={submitting}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Submit
            </Button>
          ) : (
            <Button onClick={() => goToIndex(idx + 1)}>Next</Button>
          )}
        </div>
      </footer>
    </div>
  );
}