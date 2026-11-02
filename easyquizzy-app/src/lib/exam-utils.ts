import { ApiError, isSchoolRequiredError } from "./api";

// ─── Types (what the server answers; see /quiz/exam/...) ──
export type Marking = { correct: number; incorrect: number; unattempted: number };

export type ExamCard = {
  id: string;
  name: string;
  description: string | null;
  question_count: number;
  duration_minutes: number | null;
  duration_seconds: number | null;
  marking: Marking;
  negative_marking: boolean | null;
  opens_at: string | null;
  closes_at: string | null;
  state: "upcoming" | "open" | "ended";
  max_attempts: number; // 0 = no limit
  attempts_used: number;
  in_progress_attempt_id: string | null;
  last_attempt: { attempt_id: string; status: string; marks: number | null; max_marks: number | null; submitted_at: string | null } | null;
  can_start: boolean;
  reason: string | null;
};

export type ExamAttempt = {
  id: string;
  assessment_id: string;
  name: string | null;
  status: string;
  expires_at: string | null;
  remaining_seconds: number;
  duration_seconds: number;
  num_questions: number;
  marking: Marking;
  allow_review: boolean;
};

export type ExamQuestion = {
  id: string;
  position: number | null;
  question: string;
  options: string[];
  topic?: string | null;
  chapter?: string | null;
};

export type AnswerState = { selected_index: number | null; marked_for_review: boolean };

export type ReviewInfo = { enabled: boolean; available: boolean; available_at: string | null };

export type ExamResult = {
  status: string;
  timed_out: boolean;
  marks: number | null;
  max_marks: number | null;
  correct: number | null;
  wrong: number | null;
  unattempted: number | null;
  total: number | null;
  accuracy: number | null;
  avg_time_ms: number | null;
  submitted_at: string | null;
};

export type Gamification = {
  xp_earned: number;
  new_badges: { code?: string; name: string; icon?: string; description?: string }[];
  stats?: { xp: number; level: number; current_streak: number; league: string };
} | null;

export type ExamOutcome = { status: string; attempt: ExamAttempt; result: ExamResult; review: ReviewInfo; gamification?: Gamification };

// ─── Formatting ───────────────────────────────────────────
// Marks can be decimal or negative: 62 -> "62", 62.5 -> "62.5", -1.25 -> "-1.25"
export function formatMarks(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "-";
  const v = Number(n);
  return Number.isInteger(v) ? String(v) : String(parseFloat(v.toFixed(2)));
}

export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(sec).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString();
}

export function formatPercent(x: number | null | undefined): string {
  return x === null || x === undefined ? "-" : `${Math.round(Number(x) * 100)}%`;
}

export function markingText(m: Marking, negative: boolean | null | undefined): string {
  const plus = `+${formatMarks(m.correct)}`;
  return negative && m.incorrect ? `${plus} / ${formatMarks(m.incorrect)}` : plus;
}

// What the result screen says about the review. The answers are NEVER shown unless review.available is true.
export function reviewNote(r: ReviewInfo | null | undefined): string | null {
  if (!r || r.available) return null;
  if (!r.enabled) return "The organiser has switched off the answer review for this exam.";
  if (r.available_at) return `Answers will be available from ${formatWhen(r.available_at)}.`;
  return "Answers will be available after the exam closes.";
}

// ─── Errors ───────────────────────────────────────────────
// message = the server's own text. retry = show "Try again" (only when trying again can help: no network,
// a timeout, 503 "waking up", 504). school = "Please choose your school first." (the school gate opens the school screen).
export function errorInfo(e: unknown): { message: string; retry: boolean; school: boolean } {
  if (isSchoolRequiredError(e)) return { message: "Please choose your school first.", retry: false, school: true };
  if (e instanceof ApiError) {
    const retry = e.kind === "network" || e.kind === "timeout" || e.status === 503 || e.status === 504;
    return { message: e.message, retry, school: false };
  }
  return { message: e instanceof Error ? e.message : "Something went wrong", retry: false, school: false };
}

// ─── The answer of the last submit, kept in memory for the result screen ───
// (the submit answer has the XP / badges, which "GET attempt" does not give)
const outcomes: Record<string, ExamOutcome> = {};
export const examStore = {
  set(attemptId: string, o: ExamOutcome) { outcomes[attemptId] = o; },
  get(attemptId: string): ExamOutcome | undefined { return outcomes[attemptId]; },
};
