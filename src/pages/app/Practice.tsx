import { useAuth } from "@/hooks/useAuth";
import { quizApi } from "@/integrations/api";
import { cn } from "@/lib/utils";
import { BookOpen, Loader2, Sparkles, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

type CatalogItem = { code: string; name: string; count: number };
type CatalogChapter = CatalogItem & { subject_code: string | null; grades: string[] };
type Catalog = { subjects: CatalogItem[]; grades: CatalogItem[]; chapters: CatalogChapter[] };

// A subject chip is shown if it has at least this many questions in the bank.
// 1 = every subject that has any question gets a chip (the session cards then warn
// "Only N questions available here" when the pick is small).
const MIN_QUESTIONS_FOR_SUBJECT = 1;

// A chapter chip is shown only if it has at least this many questions
// (those few questions still come up when "All chapters" is selected).
const MIN_QUESTIONS_FOR_CHAPTER = 5;

const PRESETS = [
  { key: "quick", title: "Quick 10", desc: "10 questions · 5 min", icon: Zap, n: 10, secs: 300 },
  { key: "adaptive", title: "Adaptive 20", desc: "20 questions · 12 min", icon: Sparkles, n: 20, secs: 720 },
  { key: "exam", title: "Mock exam 30", desc: "30 questions · 25 min", icon: BookOpen, n: 30, secs: 1500 },
] as const;

export default function Practice() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [subject, setSubject] = useState<string | null>(null); // subject code, e.g. HISTORY
  const [grade, setGrade] = useState<string | null>(null);     // class code, e.g. G7
  const [chapter, setChapter] = useState<string | null>(null); // chapter code, e.g. RIVERS
  const [busy, setBusy] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogState, setCatalogState] = useState<"loading" | "ready" | "error">("loading");

  function loadCatalog() {
    setCatalogState("loading");
    quizApi
      .catalog()
      .then((c: Catalog) => { setCatalog(c); setCatalogState("ready"); })
      .catch(() => setCatalogState("error"));
  }

  useEffect(() => {
    if (user) loadCatalog();
  }, [user?.id]);

  // Chips come from what REALLY has questions (Admin Console), not from a fixed list.
  const subjects = (catalog?.subjects ?? [])
    .filter((s) => s.count >= MIN_QUESTIONS_FOR_SUBJECT)
    .sort((a, b) => b.count - a.count);
  const subjectChapters = subject ? (catalog?.chapters ?? []).filter((c) => c.subject_code === subject) : [];
  const gradesOfSubject = new Set(subjectChapters.flatMap((c) => c.grades));
  const grades = (catalog?.grades ?? []).filter((g) => !subject || gradesOfSubject.has(g.code));
  const chapters = subjectChapters
    .filter((c) => c.count >= MIN_QUESTIONS_FOR_CHAPTER)
    .filter((c) => !grade || c.grades.includes(grade))
    .sort((a, b) => b.count - a.count);

  const subjectInfo = subjects.find((s) => s.code === subject);
  const chapterInfo = chapters.find((c) => c.code === chapter);
  // How many questions exist for the current pick (unknown when a class is also picked).
  const available: number | null = grade ? null : (chapterInfo?.count ?? subjectInfo?.count ?? null);

  function pickSubject(code: string | null) { setSubject(code); setGrade(null); setChapter(null); }
  function pickGrade(code: string | null) { setGrade(code); setChapter(null); }

  async function start(preset: typeof PRESETS[number]) {
    setBusy(preset.key);
    try {
      const data = await quizApi.start("general", null, preset.n, preset.secs, { subject, grade, chapter });
      if (!data?.attempt?.id) throw new Error("Could not start exam");
      sessionStorage.setItem(`exam:${data.attempt.id}`, JSON.stringify(data));
      navigate(`/app/exam/${data.attempt.id}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not start exam";
      toast.error(msg);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="px-5 pt-8 pb-32 safe-top">
      <h1 className="text-2xl font-bold">Practice</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Adaptive engine picks questions tuned to your level.
      </p>

      {/* Subject */}
      <h2 className="mt-6 text-sm font-semibold text-muted-foreground">Subject</h2>
      <div className="mt-2 flex flex-wrap gap-2">
        <Chip active={!subject} onClick={() => pickSubject(null)}>All</Chip>
        {subjects.map((s) => (
          <Chip key={s.code} active={subject === s.code} onClick={() => pickSubject(s.code)}>{s.name}</Chip>
        ))}
      </div>
      {catalogState === "loading" && (
        <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
          Loading subjects... the first load can take 1-2 minutes.
        </p>
      )}
      {catalogState === "error" && (
        <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
          Could not load subjects. You can still practice "All".
          <button onClick={loadCatalog} className="font-semibold text-primary hover:underline">Retry</button>
        </p>
      )}

      {/* Class */}
      {grades.length > 0 && (
        <>
          <h2 className="mt-6 text-sm font-semibold text-muted-foreground">Class</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            <Chip active={!grade} onClick={() => pickGrade(null)}>All classes</Chip>
            {grades.map((g) => (
              <Chip key={g.code} active={grade === g.code} onClick={() => pickGrade(g.code)}>{g.name}</Chip>
            ))}
          </div>
        </>
      )}

      {/* Chapter (only after a subject is picked, and only chapters with enough questions) */}
      {subject && chapters.length > 0 && (
        <>
          <h2 className="mt-6 text-sm font-semibold text-muted-foreground">Chapter</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            <Chip active={!chapter} onClick={() => setChapter(null)}>All chapters</Chip>
            {chapters.map((c) => (
              <Chip key={c.code} active={chapter === c.code} onClick={() => setChapter(c.code)}>
                {c.name} ({c.count})
              </Chip>
            ))}
          </div>
        </>
      )}

      <h2 className="mt-6 text-sm font-semibold text-muted-foreground">Pick a session</h2>
      <div className="mt-2 grid gap-3">
        {PRESETS.map((p) => {
          const short = available !== null && available < p.n;
          return (
            <button
              key={p.key}
              disabled={busy !== null}
              onClick={() => start(p)}
              className="flex items-center justify-between rounded-2xl border border-border bg-card p-4 text-left shadow-soft transition-colors hover:border-primary/40 disabled:opacity-60"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-primary text-primary-foreground">
                  <p.icon className="h-5 w-5" />
                </div>
                <div>
                  <div className="font-semibold">{p.title}</div>
                  <div className="text-xs text-muted-foreground">{p.desc}</div>
                  {short && (
                    <div className="mt-0.5 text-xs font-semibold text-amber-600">
                      Only {available} question{available === 1 ? "" : "s"} available here
                    </div>
                  )}
                </div>
              </div>
              {busy === p.key && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
            </button>
          );
        })}
      </div>

      {busy !== null && (
        <p className="mt-3 text-center text-xs text-muted-foreground">
          Loading questions... The first load can take 1-2 minutes. Please keep the page open.
        </p>
      )}
    </div>
  );
}

function Chip({ active, children, onClick }: { active: boolean; children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "rounded-full border px-3 py-1.5 text-sm font-medium transition-colors",
        active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:border-primary/40",
      )}
    >
      {children}
    </button>
  );
}