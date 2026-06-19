import { useEffect, useState } from "react";
import { Navigate, Link } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Loader2, ChevronLeft, Plus, Trash2, Target } from "lucide-react";
import { toast } from "sonner";

const KINDS = ["ad", "book", "course", "affiliate"] as const;
const TIERS = ["free", "premium", "pro"] as const;
const COHORTS = [
  "new_user", "struggling", "improving", "consistent_learner",
  "high_performer", "premium_candidate", "at_risk", "dormant",
];

interface Product {
  id: string;
  kind: string;
  title: string;
  description: string | null;
  image_url: string | null;
  target_url: string;
  vendor: string | null;
  price_cents: number | null;
  currency: string | null;
  target_tiers: string[];
  target_cohorts: string[];
  target_topics: string[];
  min_accuracy: number;
  max_accuracy: number;
  priority: number;
  active: boolean;
}

const BLANK: Omit<Product, "id"> = {
  kind: "book",
  title: "",
  description: "",
  image_url: "",
  target_url: "",
  vendor: "",
  price_cents: null,
  currency: "INR",
  target_tiers: ["free"],
  target_cohorts: [],
  target_topics: [],
  min_accuracy: 0,
  max_accuracy: 1,
  priority: 10,
  active: true,
};

export default function AdminRecommendations() {
  const { isAdmin, loading: authLoading, user } = useAuth();
  const [rows, setRows] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Omit<Product, "id">>(BLANK);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("affiliate_products")
      .select("*")
      .order("priority", { ascending: false });
    if (error) toast.error(error.message);
    setRows((data ?? []) as Product[]);
    setLoading(false);
  };
  useEffect(() => { if (isAdmin) load(); }, [isAdmin]);

  const create = async () => {
    if (!draft.title || !draft.target_url) {
      toast.error("Title and URL are required");
      return;
    }
    setSaving(true);
    const { error } = await supabase.from("affiliate_products").insert({
      ...draft,
      description: draft.description || null,
      image_url: draft.image_url || null,
      vendor: draft.vendor || null,
      created_by: user?.id ?? null,
    });
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Recommendation added");
    setDraft(BLANK);
    load();
  };

  const update = async (id: string, patch: Partial<Product>) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    const { error } = await supabase.from("affiliate_products").update(patch).eq("id", id);
    if (error) { toast.error(error.message); load(); }
  };

  const remove = async (id: string) => {
    if (!confirm("Delete this recommendation?")) return;
    const { error } = await supabase.from("affiliate_products").delete().eq("id", id);
    if (error) { toast.error(error.message); return; }
    toast.success("Deleted");
    load();
  };

  if (authLoading) return <div className="flex min-h-dvh items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
  if (!isAdmin) return <Navigate to="/app" replace />;

  return (
    <div className="mx-auto min-h-dvh w-full max-w-3xl px-5 py-6 safe-top">
      <header className="mb-6 flex items-center gap-3">
        <Link to="/app" className="text-muted-foreground"><ChevronLeft className="h-5 w-5" /></Link>
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><Target className="h-6 w-6 text-primary" /> Targeted Recommendations</h1>
          <p className="text-sm text-muted-foreground">Books, courses, ads and affiliates targeted by cohort, tier and accuracy band.</p>
        </div>
      </header>

      <section className="mb-8 rounded-2xl border border-border bg-card p-5 shadow-soft">
        <h2 className="mb-4 text-lg font-semibold">Add new</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Kind">
            <select className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value })}>
              {KINDS.map((k) => <option key={k}>{k}</option>)}
            </select>
          </Field>
          <Field label="Vendor"><Input value={draft.vendor ?? ""} onChange={(e) => setDraft({ ...draft, vendor: e.target.value })} /></Field>
          <Field label="Title" full><Input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></Field>
          <Field label="Description" full><Textarea rows={2} value={draft.description ?? ""} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></Field>
          <Field label="Target URL" full><Input value={draft.target_url} onChange={(e) => setDraft({ ...draft, target_url: e.target.value })} placeholder="https://… or /app/pricing" /></Field>
          <Field label="Image URL"><Input value={draft.image_url ?? ""} onChange={(e) => setDraft({ ...draft, image_url: e.target.value })} /></Field>
          <Field label="Price (cents)"><Input type="number" value={draft.price_cents ?? ""} onChange={(e) => setDraft({ ...draft, price_cents: e.target.value ? Number(e.target.value) : null })} /></Field>
          <Field label="Tiers (comma)" full><Input value={draft.target_tiers.join(",")} onChange={(e) => setDraft({ ...draft, target_tiers: parseList(e.target.value) })} /></Field>
          <Field label="Cohorts (comma)" full><Input value={draft.target_cohorts.join(",")} onChange={(e) => setDraft({ ...draft, target_cohorts: parseList(e.target.value) })} placeholder={COHORTS.join(", ")} /></Field>
          <Field label="Topics (comma)" full><Input value={draft.target_topics.join(",")} onChange={(e) => setDraft({ ...draft, target_topics: parseList(e.target.value) })} placeholder="quant, english, gk" /></Field>
          <Field label="Min accuracy (0-1)"><Input type="number" step="0.05" min="0" max="1" value={draft.min_accuracy} onChange={(e) => setDraft({ ...draft, min_accuracy: Number(e.target.value) })} /></Field>
          <Field label="Max accuracy (0-1)"><Input type="number" step="0.05" min="0" max="1" value={draft.max_accuracy} onChange={(e) => setDraft({ ...draft, max_accuracy: Number(e.target.value) })} /></Field>
          <Field label="Priority"><Input type="number" value={draft.priority} onChange={(e) => setDraft({ ...draft, priority: Number(e.target.value) })} /></Field>
        </div>
        <Button className="mt-4 w-full" onClick={create} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />} Add recommendation
        </Button>
      </section>

      <h2 className="mb-3 text-lg font-semibold">Existing ({rows.length})</h2>
      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
      ) : (
        <div className="grid gap-3">
          {rows.map((r) => (
            <article key={r.id} className="rounded-2xl border border-border bg-card p-4 shadow-soft">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold uppercase tracking-wider text-primary">{r.kind}{r.vendor ? ` · ${r.vendor}` : ""}</div>
                  <div className="font-semibold">{r.title}</div>
                  {r.description && <p className="mt-0.5 text-xs text-muted-foreground">{r.description}</p>}
                  <div className="mt-2 flex flex-wrap gap-1 text-xs">
                    <Chip>tiers: {r.target_tiers.join(",") || "—"}</Chip>
                    <Chip>cohorts: {r.target_cohorts.join(",") || "any"}</Chip>
                    <Chip>topics: {r.target_topics.join(",") || "any"}</Chip>
                    <Chip>acc: {r.min_accuracy}–{r.max_accuracy}</Chip>
                    <Chip>prio: {r.priority}</Chip>
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  <Switch checked={r.active} onCheckedChange={(v) => update(r.id, { active: v })} />
                  <Button size="sm" variant="ghost" onClick={() => remove(r.id)}>
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
              </div>
            </article>
          ))}
          {rows.length === 0 && <p className="text-sm text-muted-foreground">No recommendations yet.</p>}
        </div>
      )}
    </div>
  );
}

function parseList(s: string): string[] {
  return s.split(",").map((x) => x.trim()).filter(Boolean);
}

function Field({ label, full, children }: { label: string; full?: boolean; children: React.ReactNode }) {
  return (
    <div className={full ? "sm:col-span-2" : undefined}>
      <Label className="mb-1 block text-xs">{label}</Label>
      {children}
    </div>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return <span className="rounded-full bg-secondary px-2 py-0.5 text-secondary-foreground">{children}</span>;
}
