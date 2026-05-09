import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Loader2, Swords, Trophy, Clock } from "lucide-react";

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

  // Initial load
  useEffect(() => {
    if (!roomId) return;
    supabase.from("match_rooms").select("*").eq("id", roomId).maybeSingle().then(({ data }) => {
      if (data) setRoom(data as Room);
    });
  }, [roomId]);

  // Realtime subscription
  useEffect(() => {
    if (!roomId) return;
    const channel = supabase
      .channel(`battle:${roomId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "match_rooms", filter: `id=eq.${roomId}` },
        (payload) => setRoom(payload.new as Room))
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [roomId]);

  // Load current question whenever current_idx changes
  useEffect(() => {
    if (!room || room.status !== "active") return;
    const qid = room.question_ids[room.current_idx];
    if (!qid) return;
    if (lastQIdxRef.current !== room.current_idx) {
      lastQIdxRef.current = room.current_idx;
      setSelected(null);
      setQuestionStart(Date.now());
      supabase.from("question_bank").select("id, question, options").eq("id", qid).single().then(({ data }) => {
        if (data) setQuestion({ id: data.id, question: data.question, options: data.options as string[] });
      });
    }
  }, [room]);

  if (!room) return <Center><Loader2 className="h-6 w-6 animate-spin text-primary" /></Center>;

  const isHost = user?.id === room.host_id;
  const myScore = isHost ? room.host_score : room.opponent_score;
  const oppScore = isHost ? room.opponent_score : room.host_score;
  const myAnswers = isHost ? room.host_answers : room.opponent_answers;
  const oppAnswers = isHost ? room.opponent_answers : room.host_answers;
  const iAnswered = myAnswers.some((a: any) => a.idx === room.current_idx);
  const oppAnsweredCurrent = oppAnswers.some((a: any) => a.idx === room.current_idx);

  // WAITING STATE
  if (room.status === "waiting") {
    return (
      <Center>
        <div className="text-center space-y-4 px-6">
          <Swords className="mx-auto h-12 w-12 text-primary animate-pulse" />
          <h1 className="text-2xl font-bold">Searching for opponent…</h1>
          <p className="text-sm text-muted-foreground">Topic: {room.topic} · Difficulty {room.difficulty} · {room.num_questions} questions</p>
          <Button variant="outline" onClick={() => navigate("/app/multiplayer")}>Cancel</Button>
        </div>
      </Center>
    );
  }

  // FINISHED STATE
  if (room.status === "finished") {
    const won = room.winner_id === user?.id;
    const draw = room.winner_id == null;
    return (
      <div className="mx-auto min-h-dvh w-full max-w-md bg-background safe-top pb-12">
        <header className="bg-gradient-hero px-6 pt-8 pb-12 text-primary-foreground text-center">
          <Trophy className="mx-auto h-12 w-12" />
          <h1 className="mt-2 text-3xl font-bold">{draw ? "Draw!" : won ? "Victory!" : "Defeat"}</h1>
          <div className="mt-6 flex items-center justify-center gap-6 text-2xl font-bold">
            <div>
              <div className="text-xs uppercase opacity-80">You</div>
              <div>{myScore}</div>
            </div>
            <div className="text-3xl opacity-60">vs</div>
            <div>
              <div className="text-xs uppercase opacity-80">Opponent</div>
              <div>{oppScore}</div>
            </div>
          </div>
        </header>
        <div className="p-5 space-y-3">
          <Button className="w-full" onClick={() => navigate("/app/multiplayer")}>Play again</Button>
          <Button variant="outline" className="w-full" onClick={() => navigate("/app")}>Home</Button>
        </div>
      </div>
    );
  }

  // ACTIVE STATE
  const submit = async (idx: number) => {
    if (iAnswered || submitting) return;
    setSubmitting(true);
    setSelected(idx);
    try {
      const { data, error } = await supabase.functions.invoke("mp-answer", {
        body: { room_id: room.id, question_idx: room.current_idx, selected_index: idx, time_ms: Date.now() - questionStart },
      });
      if (error) throw error;
      if ((data as any)?.error) throw new Error((data as any).error);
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
        <div className="text-xs font-semibold text-muted-foreground">
          Q{room.current_idx + 1}/{room.num_questions}
        </div>
        <Score label="Opp" score={oppScore} />
      </header>

      <div className="p-5">
        {!question ? (
          <Center><Loader2 className="h-6 w-6 animate-spin text-primary" /></Center>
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
                      isSelected
                        ? "border-primary bg-primary/10"
                        : iAnswered
                        ? "border-border bg-muted/50 opacity-60"
                        : "border-border bg-card hover:border-primary/40 active:scale-[0.99]"
                    }`}
                  >
                    <span className="mr-2 font-bold text-primary">{String.fromCharCode(65 + i)}.</span>
                    {opt}
                  </button>
                );
              })}
            </div>
            {iAnswered && (
              <div className="mt-5 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <Clock className="h-4 w-4" />
                {oppAnsweredCurrent ? "Loading next question…" : "Waiting for opponent…"}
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
