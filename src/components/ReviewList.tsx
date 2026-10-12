// src/components/ReviewList.tsx   (NEW)
//
// Shows finished questions one by one: the question, every option, the CORRECT
// option in green, the user's WRONG choice in red, and the explanation.
// Used by the History section on the Profile page. The exam result screen can
// use the same component (pass the "review" array that /quiz/submit returns).

import { CheckCircle2, XCircle } from "lucide-react";

export type ReviewItem = {
  question_id: string;
  question: string;
  options: string[];
  correct_index: number;
  selected_index?: number | null;
  is_correct?: boolean;
  explanation?: string | null;
  topic?: string | null;      // practice tests
  category?: string | null;   // daily GK
  chapter?: string | null;
};

export function ReviewList({ items }: { items: ReviewItem[] }) {
  if (items.length === 0) {
    return <p className="py-3 text-center text-xs text-muted-foreground">No questions saved for this one.</p>;
  }
  return (
    <div className="space-y-3">
      {items.map((q, i) => {
        const answered = q.selected_index !== null && q.selected_index !== undefined;
        const label = q.topic || q.category;
        return (
          <div key={q.question_id} className="rounded-xl border border-border bg-background p-3">
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-muted-foreground">Q{i + 1}</span>
              {label && (
                <span className="rounded-full bg-muted px-2 py-0.5 font-medium uppercase tracking-wide text-muted-foreground">
                  {label}
                </span>
              )}
              {q.chapter && q.chapter !== "General" && (
                <span className="rounded-full border border-border px-2 py-0.5 text-muted-foreground">{q.chapter}</span>
              )}
              {!answered && <span className="font-medium text-amber-600">Not answered</span>}
            </div>
            <p className="text-sm font-medium leading-snug">{q.question}</p>
            <div className="mt-2 grid gap-1.5">
              {q.options.map((opt, idx) => {
                const isCorrect = idx === q.correct_index;
                const isWrongPick = answered && idx === q.selected_index && !isCorrect;
                return (
                  <div
                    key={idx}
                    className={`flex items-center justify-between rounded-lg border px-3 py-2 text-sm ${
                      isCorrect ? "border-success bg-success/10" :
                      isWrongPick ? "border-destructive bg-destructive/10" :
                      "border-border"
                    }`}
                  >
                    <span>
                      {opt}
                      {answered && idx === q.selected_index && (
                        <span className="ml-2 text-[10px] uppercase text-muted-foreground">your answer</span>
                      )}
                    </span>
                    {isCorrect && <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />}
                    {isWrongPick && <XCircle className="h-4 w-4 shrink-0 text-destructive" />}
                  </div>
                );
              })}
            </div>
            {q.explanation && (
              <p className="mt-2 rounded-lg bg-muted/50 p-2 text-xs leading-relaxed text-muted-foreground">
                <span className="font-semibold">Why: </span>{q.explanation}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}