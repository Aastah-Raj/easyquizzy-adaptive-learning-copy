import { apiFetch } from "./api";

// The school exams (published by the school's organiser). Needs `apiFetch` to be exported from lib/api.ts.
const SLOW_TIMEOUT_MS = 150_000; // the Admin Console may be asleep: it needs up to ~2 minutes to wake up

// Answers sent while the exam runs: leave `selected_index` OUT to keep the saved answer, send null to clear it.
export type ExamAnswerIn = {
  question_id: string;
  selected_index?: number | null;
  marked_for_review?: boolean;
  time_ms?: number;
};

export const examApi = {
  // The exams of the student's own school
  available: () => apiFetch("/quiz/exam/available", {}, SLOW_TIMEOUT_MS),

  // Starts the exam, or RESUMES the running attempt (the server decides). The server owns the clock.
  start: (assessment_id: string) =>
    apiFetch("/quiz/exam/start", { method: "POST", body: JSON.stringify({ assessment_id }) }, SLOW_TIMEOUT_MS),

  // A running attempt (same answer as start) or a finished one ({ status, attempt, result, review })
  getAttempt: (attempt_id: string) => apiFetch(`/quiz/exam/attempts/${attempt_id}`),

  // up to 100 answers per call -> { saved, server_time, remaining_seconds }
  saveAnswers: (attempt_id: string, answers: ExamAnswerIn[]) =>
    apiFetch(`/quiz/exam/attempts/${attempt_id}/answers`, { method: "PUT", body: JSON.stringify({ answers }) }),

  // `answers` = the last sync of whatever the phone still holds (up to 100, may be empty)
  submit: (attempt_id: string, answers: ExamAnswerIn[] = []) =>
    apiFetch(`/quiz/exam/attempts/${attempt_id}/submit`, { method: "POST", body: JSON.stringify({ answers }) }),

  // Correct answers: the server refuses (403 with a readable text) until the review is open
  review: (attempt_id: string) => apiFetch(`/quiz/exam/attempts/${attempt_id}/review`),

  history: (limit = 50, offset = 0) => apiFetch(`/quiz/exam/history?limit=${limit}&offset=${offset}`),

  // The student's own trend across their last few exams, broken down by topic ("cluster")
  report: (limit = 5) => apiFetch(`/quiz/exam/report?limit=${limit}`),
};
