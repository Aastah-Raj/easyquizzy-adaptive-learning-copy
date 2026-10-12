import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { battleApi, quizApi } from "@/integrations/api";
import { Loader2, Swords } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

// CHANGES in this version (the look with dropdowns is kept):
//   * Subjects come from the backend catalog (what REALLY has questions) and use the SAME codes as the
//     mobile app (HISTORY, GK, MATHS ...). Before, this page sent "gk", "math" ... and the backend only
//     matches a waiting room with the exact same text, so web and mobile players never met.
//   * Difficulty is "Any" or Level 1-4, like the mobile app (the bank has only 2 Level-5 questions).
//   * The subtitle was wrong: the winner is decided by SCORE, not by speed.

type CatalogItem = { code: string; name: string; count: number };
type Catalog = { subjects: CatalogItem[] };

// 1 = show every subject that has any question (a small subject gives a shorter match).
const MIN_QUESTIONS_FOR_SUBJECT = 1;

// "General" = any subject (the backend treats it as "no subject filter").
const ANY_SUBJECT = "General";

// 0 = any level.
const DIFFICULTIES: { value: number; label: string }[] = [
  { value: 0, label: "Any" },
  { value: 1, label: "Level 1" },
  { value: 2, label: "Level 2" },
  { value: 3, label: "Level 3" },
  { value: 4, label: "Level 4" },
];
const QUESTION_COUNTS = [3, 5, 7, 10];

export default function Multiplayer() {
  const navigate = useNavigate();
  const [topic, setTopic] = useState<string>(ANY_SUBJECT); // subject CODE, e.g. HISTORY
  const [difficulty, setDifficulty] = useState<number>(0);
  const [num, setNum] = useState<number>(5);
  const [busy, setBusy] = useState(false);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogState, setCatalogState] = useState<"loading" | "ready" | "error">("loading");

  function loadCatalog() {
    setCatalogState("loading");
    quizApi
      .catalog()
      .then((c: Catalog) => { setCatalog(c); setCatalogState("ready"); })
      .catch(() => setCatalogState("error"));
  }
  useEffect(() => { loadCatalog(); }, []);

  const subjects = (catalog?.subjects ?? [])
    .filter((s) => s.count >= MIN_QUESTIONS_FOR_SUBJECT)
    .sort((a, b) => b.count - a.count);

  const findMatch = async () => {
    setBusy(true);
    try {
      const data = await battleApi.join(topic, difficulty, num);
      if (!data?.room_id) throw new Error("Could not create the match");
      navigate(`/app/battle/${data.room_id}`);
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
          <p className="text-sm text-muted-foreground">Real-time 1v1 — the higher score wins.</p>
        </div>
      </header>

      <div className="mt-6 space-y-4 rounded-2xl border border-border bg-card p-5 shadow-soft">
        <div>
          <Label>Subject</Label>
          <Select value={topic} onValueChange={setTopic}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY_SUBJECT}>Any subject</SelectItem>
              {subjects.map((s) => (
                <SelectItem key={s.code} value={s.code}>{s.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {catalogState === "loading" && (
            <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
              Loading subjects... the first load can take 1-2 minutes.
            </p>
          )}
          {catalogState === "error" && (
            <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              Could not load subjects. "Any subject" still works.
              <button onClick={loadCatalog} className="font-semibold text-primary hover:underline">Retry</button>
            </p>
          )}
        </div>
        <div>
          <Label>Difficulty</Label>
          <Select value={String(difficulty)} onValueChange={(v) => setDifficulty(+v)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {DIFFICULTIES.map((d) => (
                <SelectItem key={d.value} value={String(d.value)}>{d.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>Questions</Label>
          <Select value={String(num)} onValueChange={(v) => setNum(+v)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {QUESTION_COUNTS.map((n) => (
                <SelectItem key={n} value={String(n)}>{n}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button onClick={findMatch} disabled={busy} size="lg" className="w-full bg-gradient-primary">
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Swords className="mr-2 h-4 w-4" />}
          {busy ? "Finding..." : "Find opponent"}
        </Button>
      </div>

      {busy && (
        <p className="mt-3 text-center text-xs text-muted-foreground">
          Setting up your match... The first load can take 1-2 minutes. Please keep the page open.
        </p>
      )}

      <p className="mt-4 text-center text-xs text-muted-foreground">
        We'll match you with the next quizzer queueing for the same subject & level.
      </p>
    </div>
  );
}