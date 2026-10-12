import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { battleApi } from "@/integrations/api";
import { Clock, Loader2, Swords, Trophy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";

// CHANGES in this version (the look of the screen is the same):
//   * The server no longer shows you the other player's answer / score for the question you are
//     on (it was possible to wait, look at their result and copy the right answer). Their score
//     now goes up after BOTH of you have answered a question. "other_answered_current" tells us
//     whether they already answered the question you are on.
//   * "Cancel" while searching now really deletes the waiting room (before, it only left the page).
//   * If the room no longer exists (host cancelled) the screen goes back instead of spinning forever.
//   * Polling stops when the match is finished.

interface Room {
  id: string;
  status: "waiting" | "active" | "finished";
  topic: string;
  difficulty: number;
  num_questions: number;
  question_ids: string[];
  host_id: string;
  opponent_id: string | null;
  host_score: number;
  opponent_score: number;
  host_answers: any[];
  opponent_answers: any[];
  current_idx: number;
  winner_id: string | null;
  other_answered_current?: boolean;
  question?: Question | null;
}

interface Question {
  id: string;
  question: string;
  options: string[];
}

export default function Battle() {
  const { roomId = "" } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [room, setRoom] = useState<Room | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [questionStart, setQuestionStart] = useState<number>(Date.now());
  const lastQIdxRef = useRef<number>(-1);

  // Poll room every 2 seconds (replacing Supabase realtime)
  useEffect(() => {
    if (!roomId) return;
    let stopped = false;
    let timer: ReturnType<typeof setInterval> | undefined;

    const fetchRoom = () => {
      battleApi
        .getRoom(roomId)
        .then((data) => {
          if (stopped) return;
          setRoom(data as Room);
          if ((data as Room).status === "finished" && timer) clearInterval(timer);
        })
        .catch((e: unknown) => {
          const msg = e instanceof Error ? e.message : "";
          // deleted (the host cancelled) or not your room: leave instead of spinning forever
          if (/room not found/i.test(msg) && !stopped) {
            if (timer) clearInterval(timer);
            toast.error("This match is no longer available.");
            navigate("/app/multiplayer", { replace: true });
          }
          // any other error (slow server, network): just try again on the next poll
        });
    };

    fetchRoom();
    timer = setInterval(fetchRoom, 2000);
    return () => {
      stopped = true;
      if (timer) clearInterval(timer);
    };
  }, [roomId, navigate]);

  // Load current question when current_idx changes — the backend sends it with the room response
  useEffect(() => {
    if (!room || room.status !== "active") return;
    if (lastQIdxRef.current !== room.current_idx) {
      lastQIdxRef.current = room.current_idx;
      setSelected(null);
      setQuestionStart(Date.now());
    }
    // room.question is refreshed on every poll
    setQuestion(room.question ?? null);
  }, [room]);

  if (!room) return <Center><Loader2 className="h-6 w-6 animate-spin text-primary" /></Center>;

  const isHost = user?.id === room.host_id;
  const myScore = isHost ? room.host_score : room.opponent_score;
  const oppScore = isHost ? room.opponent_score : room.host_score;
  const myAnswers = isHost ? room.host_answers : room.opponent_answers;
  const iAnswered = (myAnswers || []).some((a: any) => a.idx === room.current_idx);

  async function cancelSearch() {
    try {
      await battleApi.cancel(room!.id);
    } catch {
      // we are leaving anyway; the server also removes abandoned rooms
    }
    navigate("/app/multiplayer");
  }

  if (room.status === "waiting") {
    return (
      <Center>
        <div className="text-center space-y-4 px-6">
          <Swords className="mx-auto h-12 w-12 text-primary animate-pulse" />
          <h1 className="text-2xl font-bold">Searching for opponent…</h1>
          <p className="text-sm text-muted-foreground">Topic: {room.topic} · Difficulty {room.difficulty} · {room.num_questions} questions</p>
          <Button variant="outline" onClick={cancelSearch}>Cancel</Button>
        </div>
      </Center>
    );
  }

  if (room.status === "finished") {
    const won = room.winner_id === user?.id;
    const draw = room.winner_id == null;
    return (
      <div className="mx-auto min-h-dvh w-full max-w-md bg-background safe-top pb-12">
        <header className="bg-gradient-hero px-6 pt-8 pb-12 text-primary-foreground text-center">
          <Trophy className="mx-auto h-12 w-12" />
          <h1 className="mt-2 text-3xl font-bold">{draw ? "Draw!" : won ? "Victory!" : "Defeat"}</h1>
          <div className="mt-6 flex items-center justify-center gap-6 text-2xl font-bold">
            <div><div className="text-xs uppercase opacity-80">You</div><div>{myScore}</div></div>
            <div className="text-3xl opacity-60">vs</div>
            <div><div className="text-xs uppercase opacity-80">Opponent</div><div>{oppScore}</div></div>
          </div>
        </header>
        <div className="p-5 space-y-3">
          <Button className="w-full" onClick={() => navigate("/app/multiplayer")}>Play again</Button>
          <Button variant="outline" className="w-full" onClick={() => navigate("/app")}>Home</Button>
        </div>
      </div>
    );
  }

  const submit = async (idx: number) => {
    if (iAnswered || submitting) return;
    setSubmitting(true);
    setSelected(idx);
    try {
      await battleApi.answer(room.id, room.current_idx, idx, Date.now() - questionStart);
    } catch (e: any) {
      toast.error(e.message ?? "Failed to submit");
      setSelected(null);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto min-h-dvh w-full max-w-md bg-background safe-top">
      <header className="border-b border-border px-5 py-3 flex items-center justify-between">
        <Score label="You" score={myScore} highlight />
        <div className="text-xs font-semibold text-muted-foreground">Q{room.current_idx + 1}/{room.num_questions}</div>
        <Score label="Opp" score={oppScore} />
      </header>

      <div className="p-5">
        {!question ? (
          <div className="text-center py-10 text-muted-foreground">
            <Loader2 className="mx-auto h-6 w-6 animate-spin text-primary mb-3" />
            <p className="text-sm">Loading question...</p>
          </div>
        ) : (
          <>
            <h2 className="text-lg font-semibold leading-snug">{question.question}</h2>
            <div className="mt-5 space-y-2">
              {question.options.map((opt, i) => {
                const isSelected = selected === i;
                return (
                  <button
                    key={i}
                    onClick={() => submit(i)}
                    disabled={iAnswered}
                    className={`w-full rounded-2xl border p-4 text-left transition-all ${
                      isSelected ? "border-primary bg-primary/10" :
                      iAnswered ? "border-border bg-muted/50 opacity-60" :
                      "border-border bg-card hover:border-primary/40"
                    }`}
                  >
                    <span className="mr-2 font-bold text-primary">{String.fromCharCode(65 + i)}.</span>
                    {opt}
                  </button>
                );
              })}
            </div>
            {!iAnswered && room.other_answered_current && (
              <div className="mt-5 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <Clock className="h-4 w-4" />
                Opponent has answered
              </div>
            )}
            {iAnswered && (
              <div className="mt-5 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <Clock className="h-4 w-4" />
                Waiting for opponent…
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-dvh items-center justify-center">{children}</div>;
}

function Score({ label, score, highlight }: { label: string; score: number; highlight?: boolean }) {
  return (
    <div className={`text-center ${highlight ? "text-primary" : ""}`}>
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="text-xl font-bold tabular-nums">{score}</div>
    </div>
  );
}