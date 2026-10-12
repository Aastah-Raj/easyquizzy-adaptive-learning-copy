// src/components/HistorySection.tsx   (NEW)
//
// "My history" block for the Profile page. Lists the user's finished Practice
// tests and Daily GK sets (saved on the server, so they are still there after
// log out / log in). Tap one to open the question-by-question review.

import { ReviewList, type ReviewItem } from "@/components/ReviewList";
import { useAuth } from "@/hooks/useAuth";
import { gkApi, quizApi } from "@/integrations/api";
import { cn } from "@/lib/utils";
import { ChevronDown, ChevronUp, History, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";

type Tab = "practice" | "gk";
type Row = { id: string; title: string; score: number | null; total: number | null; when: string | null };

function fmtDate(value: string | null): string {
  if (!value) return "";
  const d = new Date(value);
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function HistorySection() {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>("practice");
  const [rows, setRows] = useState<Record<Tab, Row[] | null>>({ practice: null, gk: null });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, ReviewItem[]>>({});
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const isGuest = (user?.email ?? "").endsWith("@guest.local");

  useEffect(() => {
    if (!user || rows[tab] !== null) return;
    setLoadError(null);
    const load = tab === "practice"
      ? quizApi.history().then((d: any): Row[] =>
          (d?.attempts ?? []).map((a: any) => ({
            id: a.id, title: a.topic || "Practice test", score: a.score, total: a.total, when: a.submitted_at,
          })))
      : gkApi.history().then((d: any): Row[] =>
          (d ?? []).map((s: any) => ({
            id: s.set_id, title: "Daily GK", score: s.score, total: s.total, when: s.set_date || s.completed_at,
          })));
    load
      .then((list) => setRows((r) => ({ ...r, [tab]: list })))
      .catch((e: unknown) => setLoadError(e instanceof Error ? e.message : "Could not load history"));
  }, [user, tab, rows]);

  async function toggle(row: Row) {
    const key = `${tab}:${row.id}`;
    if (openKey === key) { setOpenKey(null); return; }
    setOpenKey(key);
    setDetailError(null);
    if (details[key]) return;
    setLoadingKey(key);
    try {
      const data: any = tab === "practice" ? await quizApi.attempt(row.id) : await gkApi.set(row.id);
      setDetails((d) => ({ ...d, [key]: (data?.review ?? []) as ReviewItem[] }));
    } catch (e: unknown) {
      setDetailError(e instanceof Error ? e.message : "Could not load this test");
    } finally {
      setLoadingKey(null);
    }
  }

  const list = rows[tab];

  return (
    <div className="mt-6">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
        <History className="h-4 w-4" /> My history
      </h2>

      {isGuest && (
        <p className="mb-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          You are using a guest account. This history is lost when you sign out - create an account to keep it.
        </p>
      )}

      <div className="mb-2 flex gap-2">
        {([["practice", "Practice"], ["gk", "Daily GK"]] as [Tab, string][]).map(([key, label]) => (
          <button
            key={key}
            onClick={() => { setTab(key); setOpenKey(null); }}
            className={cn(
              "rounded-full border px-3 py-1 text-sm font-medium transition-colors",
              tab === key ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:border-primary/40",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {loadError ? (
        <p className="rounded-2xl border border-dashed border-border p-4 text-center text-sm text-destructive">{loadError}</p>
      ) : list === null ? (
        <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>
      ) : list.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
          {tab === "practice" ? "No practice tests yet. Finish one and it will show up here." : "No Daily GK played yet."}
        </p>
      ) : (
        <ul className="space-y-2">
          {list.map((row) => {
            const key = `${tab}:${row.id}`;
            const open = openKey === key;
            return (
              <li key={row.id} className="rounded-2xl border border-border bg-card">
                <button onClick={() => toggle(row)} className="flex w-full items-center justify-between gap-3 p-3 text-left">
                  <div>
                    <div className="text-sm font-semibold">{row.title}</div>
                    <div className="text-xs text-muted-foreground">{fmtDate(row.when)}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    {row.score !== null && row.total !== null && (
                      <span className="text-sm font-bold text-primary">{row.score}/{row.total}</span>
                    )}
                    {open ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
                  </div>
                </button>
                {open && (
                  <div className="border-t border-border p-3">
                    {loadingKey === key ? (
                      <div className="flex justify-center py-4"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>
                    ) : detailError && !details[key] ? (
                      <p className="text-center text-xs text-destructive">{detailError}</p>
                    ) : (
                      <ReviewList items={details[key] ?? []} />
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}