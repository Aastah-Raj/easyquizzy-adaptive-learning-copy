import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { Loader2, Plus, Trash2, Pencil } from "lucide-react";

interface Plan {
  id?: string;
  code: string;
  name: string;
  description: string | null;
  kind: "subscription" | "one_time" | "credits";
  amount_paise: number;
  currency: string;
  interval: string | null;
  interval_count: number | null;
  entitlements: Record<string, unknown>;
  features: string[];
  active: boolean;
  sort_order: number;
}

const EMPTY: Plan = {
  code: "", name: "", description: "", kind: "one_time", amount_paise: 9900,
  currency: "INR", interval: null, interval_count: 1,
  entitlements: {}, features: [], active: true, sort_order: 100,
};

export default function AdminPlans() {
  const { isAdmin, loading: authLoading } = useAuth();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [editing, setEditing] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    const { data } = await supabase.from("billing_plans").select("*").order("sort_order");
    setPlans((data as Plan[]) ?? []);
  }
  useEffect(() => { if (isAdmin) load(); }, [isAdmin]);

  if (authLoading) return <div className="p-8"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  if (!isAdmin) return <Navigate to="/app" replace />;

  async function save() {
    if (!editing) return;
    setBusy(true);
    const payload: Record<string, unknown> = {
      ...editing,
      features: editing.features ?? [],
      entitlements: editing.entitlements ?? {},
      description: editing.description || null,
      interval: editing.kind === "subscription" ? (editing.interval ?? "monthly") : null,
      interval_count: editing.kind === "subscription" ? (editing.interval_count ?? 1) : null,
    };
    const { error } = editing.id
      ? await supabase.from("billing_plans").update(payload as never).eq("id", editing.id)
      : await supabase.from("billing_plans").insert(payload as never);
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success("Saved");
    setEditing(null);
    load();
  }

  async function remove(id: string) {
    if (!confirm("Delete plan?")) return;
    const { error } = await supabase.from("billing_plans").delete().eq("id", id);
    if (error) return toast.error(error.message);
    load();
  }

  return (
    <div className="mx-auto max-w-3xl px-5 pt-8 pb-24">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Billing plans</h1>
        <Button onClick={() => setEditing({ ...EMPTY })}>
          <Plus className="mr-1 h-4 w-4" /> New plan
        </Button>
      </div>

      {editing && (
        <div className="mt-4 rounded-2xl border border-border bg-card p-4">
          <h2 className="font-semibold">{editing.id ? "Edit plan" : "New plan"}</h2>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Field label="Code"><Input value={editing.code} onChange={(e) => setEditing({ ...editing, code: e.target.value })} /></Field>
            <Field label="Name"><Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></Field>
            <Field label="Kind">
              <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={editing.kind}
                onChange={(e) => setEditing({ ...editing, kind: e.target.value as Plan["kind"] })}>
                <option value="one_time">One-time</option>
                <option value="subscription">Subscription</option>
                <option value="credits">Credits</option>
              </select>
            </Field>
            <Field label="Price (₹)">
              <Input type="number" value={editing.amount_paise / 100}
                onChange={(e) => setEditing({ ...editing, amount_paise: Math.round(Number(e.target.value) * 100) })} />
            </Field>
            {editing.kind === "subscription" && (
              <>
                <Field label="Interval">
                  <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                    value={editing.interval ?? "monthly"}
                    onChange={(e) => setEditing({ ...editing, interval: e.target.value })}>
                    <option value="monthly">monthly</option>
                    <option value="yearly">yearly</option>
                    <option value="weekly">weekly</option>
                  </select>
                </Field>
                <Field label="Interval count">
                  <Input type="number" value={editing.interval_count ?? 1}
                    onChange={(e) => setEditing({ ...editing, interval_count: Number(e.target.value) })} />
                </Field>
              </>
            )}
            <Field label="Sort order">
              <Input type="number" value={editing.sort_order}
                onChange={(e) => setEditing({ ...editing, sort_order: Number(e.target.value) })} />
            </Field>
            <Field label="Active">
              <div className="flex h-10 items-center"><Switch checked={editing.active} onCheckedChange={(v) => setEditing({ ...editing, active: v })} /></div>
            </Field>
          </div>
          <Field label="Description">
            <Textarea value={editing.description ?? ""} onChange={(e) => setEditing({ ...editing, description: e.target.value })} />
          </Field>
          <Field label="Features (one per line)">
            <Textarea rows={4}
              value={(editing.features ?? []).join("\n")}
              onChange={(e) => setEditing({ ...editing, features: e.target.value.split("\n").filter(Boolean) })} />
          </Field>
          <Field label='Entitlements JSON (e.g. {"tier":"premium","ai_credits":100,"exam_pass":"upsc"})'>
            <Textarea rows={3}
              value={JSON.stringify(editing.entitlements ?? {}, null, 2)}
              onChange={(e) => {
                try { setEditing({ ...editing, entitlements: JSON.parse(e.target.value || "{}") }); }
                catch { /* ignore */ }
              }} />
          </Field>
          <div className="mt-3 flex gap-2">
            <Button onClick={save} disabled={busy}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save
            </Button>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
          </div>
        </div>
      )}

      <div className="mt-4 grid gap-2">
        {plans.map((p) => (
          <div key={p.id} className="flex items-center justify-between rounded-2xl border border-border bg-card p-3">
            <div>
              <div className="font-semibold">{p.name} <span className="text-xs text-muted-foreground">· {p.code}</span></div>
              <div className="text-xs text-muted-foreground">
                {p.kind} · ₹{(p.amount_paise / 100).toFixed(0)}{p.interval ? ` / ${p.interval}` : ""} · {p.active ? "active" : "inactive"}
              </div>
            </div>
            <div className="flex gap-1">
              <Button size="icon" variant="ghost" onClick={() => setEditing(p)}><Pencil className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" onClick={() => p.id && remove(p.id)}><Trash2 className="h-4 w-4" /></Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5 col-span-2">
      <Label className="text-xs">{label}</Label>
      {children}
    </div>
  );
}
