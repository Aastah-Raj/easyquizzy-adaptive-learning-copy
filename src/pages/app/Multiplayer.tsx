import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Loader2, Swords } from "lucide-react";

const TOPICS = ["math","english","gk","science","reasoning","cs"];

export default function Multiplayer() {
  const navigate = useNavigate();
  const [topic, setTopic] = useState("gk");
  const [difficulty, setDifficulty] = useState(3);
  const [num, setNum] = useState(5);
  const [busy, setBusy] = useState(false);

  const findMatch = async () => {
    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke("mp-matchmake", {
        body: { topic, difficulty, num_questions: num },
      });
      if (error) throw error;
      if ((data as any)?.error) throw new Error((data as any).error);
      const room = (data as any).room;
      navigate(`/app/battle/${room.id}`);
    } catch (e: any) {
      toast.error(e.message ?? "Matchmaking failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="px-5 pt-8 safe-top pb-24">
      <header className="flex items-center gap-2">
        <Swords className="text-primary" />
        <div>
          <h1 className="text-2xl font-bold">Battle</h1>
          <p className="text-sm text-muted-foreground">Real-time 1v1 — fastest correct answers win.</p>
        </div>
      </header>

      <div className="mt-6 space-y-4 rounded-2xl border border-border bg-card p-5 shadow-soft">
        <div>
          <Label>Topic</Label>
          <Select value={topic} onValueChange={setTopic}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{TOPICS.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div>
          <Label>Difficulty</Label>
          <Select value={String(difficulty)} onValueChange={(v) => setDifficulty(+v)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{[1,2,3,4,5].map(d => <SelectItem key={d} value={String(d)}>Level {d}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div>
          <Label>Questions</Label>
          <Select value={String(num)} onValueChange={(v) => setNum(+v)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{[3,5,7,10].map(n => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <Button onClick={findMatch} disabled={busy} size="lg" className="w-full bg-gradient-primary">
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Swords className="mr-2 h-4 w-4" />}
          Find opponent
        </Button>
      </div>

      <p className="mt-4 text-center text-xs text-muted-foreground">
        We'll match you with the next quizzer queueing for the same topic & difficulty.
      </p>
    </div>
  );
}
