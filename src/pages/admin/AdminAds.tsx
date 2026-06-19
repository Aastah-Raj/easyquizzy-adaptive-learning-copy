import { useEffect, useState } from "react";
import { Navigate, Link } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Loader2, ChevronLeft, Megaphone } from "lucide-react";
import { toast } from "sonner";

interface Row {
  tier: string;
  ads_enabled: boolean;
  affiliates_enabled: boolean;
  updated_at: string;
}

const TIERS = ["free", "premium", "pro"] as const;
const TIER_LABEL: Record<string, string> = {
  free: "Free (base)",
  premium: "Premium",
  pro: "Pro",
};

export default function AdminAds() {
  const { isAdmin, loading: authLoading, user } = useAuth();
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingTier, setSavingTier] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("ads_settings")
      .select("tier, ads_enabled, affiliates_enabled, updated_at")
      .order("tier");
    if (error) toast.error(error.message);
    // Ensure all known tiers appear even if rows missing
    const byTier = new Map<string, Row>((data ?? []).map((r) => [r.tier, r as Row]));
    setRows(TIERS.map((t) => byTier.get(t) ?? { tier: t, ads_enabled: false, affiliates_enabled: false, updated_at: "" }));
    setLoading(false);
  };

  useEffect(() => { if (isAdmin) load(); }, [isAdmin]);

  const toggle = async (tier: string, field: "ads_enabled" | "affiliates_enabled", value: boolean) => {
    setSavingTier(tier);
    const current = rows.find((r) => r.tier === tier);
    const payload = {
      tier,
      ads_enabled: field === "ads_enabled" ? value : (current?.ads_enabled ?? false),
      affiliates_enabled: field === "affiliates_enabled" ? value : (current?.affiliates_enabled ?? false),
      updated_by: user?.id ?? null,
    };
    // Optimistic
    setRows((prev) => prev.map((r) => (r.tier === tier ? { ...r, [field]: value } : r)));
    const { error } = await supabase.from("ads_settings").upsert(payload, { onConflict: "tier" });
    setSavingTier(null);
    if (error) {
      toast.error(error.message);
      load();
    } else {
      toast.success(`${TIER_LABEL[tier]}: ${field === "ads_enabled" ? "Ads" : "Affiliates"} ${value ? "enabled" : "disabled"}`);
    }
  };

  if (authLoading) return <div className="flex min-h-dvh items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
  if (!isAdmin) return <Navigate to="/app" replace />;

  return (
    <div className="mx-auto min-h-dvh w-full max-w-2xl px-5 py-6 safe-top">
      <header className="mb-6 flex items-center gap-3">
        <Link to="/app" className="text-muted-foreground"><ChevronLeft className="h-5 w-5" /></Link>
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><Megaphone className="h-6 w-6 text-primary" /> Ads & Affiliates</h1>
          <p className="text-sm text-muted-foreground">Control ad slots and affiliate cards per subscription tier.</p>
        </div>
      </header>

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>
      ) : (
        <div className="grid gap-3">
          {rows.map((r) => (
            <article key={r.tier} className="rounded-2xl border border-border bg-card p-5 shadow-soft">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold">{TIER_LABEL[r.tier] ?? r.tier}</h2>
                {savingTier === r.tier && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Applies to all users on the <span className="font-medium">{r.tier}</span> tier.
              </p>
              <div className="mt-4 grid gap-3">
                <ToggleRow
                  label="Show ads"
                  description="Home feed sponsored banner"
                  checked={r.ads_enabled}
                  onChange={(v) => toggle(r.tier, "ads_enabled", v)}
                />
                <ToggleRow
                  label="Show affiliate cards"
                  description="Recommendations on exam results"
                  checked={r.affiliates_enabled}
                  onChange={(v) => toggle(r.tier, "affiliates_enabled", v)}
                />
              </div>
            </article>
          ))}
        </div>
      )}

      <Button variant="outline" className="mt-6 w-full" onClick={load}>Refresh</Button>
    </div>
  );
}

function ToggleRow({ label, description, checked, onChange }: { label: string; description: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-background p-3">
      <div>
        <div className="text-sm font-semibold">{label}</div>
        <div className="text-xs text-muted-foreground">{description}</div>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
