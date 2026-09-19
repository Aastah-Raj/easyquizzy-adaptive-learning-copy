// import { Button } from "@/components/ui/button";
// import { useAuth } from "@/hooks/useAuth";
// import { useEntitlements } from "@/hooks/useEntitlements";
// import { adminApi } from "@/integrations/api";
// import { cn } from "@/lib/utils";
// import { Check, Crown, Sparkles, Zap } from "lucide-react";
// import { useEffect, useState } from "react";
// import { toast } from "sonner";

// interface Plan {
//   id: string;
//   code: string;
//   name: string;
//   description: string | null;
//   kind: "subscription" | "one_time" | "credits";
//   amount_paise: number;
//   currency: string;
//   interval: string | null;
//   features: string[];
//   entitlements: Record<string, unknown>;
//   sort_order: number;
//   active: boolean;
// }

// const formatINR = (paise: number) =>
//   new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(paise / 100);

// export default function Pricing() {
//   const { user } = useAuth();
//   const { ent } = useEntitlements();
//   const [plans, setPlans] = useState<Plan[]>([]);
//   const [tab, setTab] = useState<"subscription" | "one_time" | "credits">("subscription");

//   useEffect(() => {
//     adminApi.getBillingPlans().then((data) => {
//       setPlans((data ?? []).filter((p: Plan) => p.active !== false));
//     }).catch(() => {});
//   }, []);

//   const filtered = plans.filter((p) => p.kind === tab);

//   return (
//     <div className="px-5 pt-8 pb-24 safe-top">
//       <h1 className="text-2xl font-bold">Upgrade</h1>
//       <p className="mt-1 text-sm text-muted-foreground">All prices in INR, GST inclusive.</p>

//       <div className="mt-3 rounded-2xl border border-border bg-card p-3 text-sm">
//         <span className="font-semibold capitalize">{ent.tier}</span> tier ·
//         {" "}{ent.ai_credits} credits ·
//         {" "}{ent.exam_passes.length} pass{ent.exam_passes.length === 1 ? "" : "es"}
//       </div>

//       <div className="mt-4 flex gap-2">
//         {(["subscription", "one_time", "credits"] as const).map((k) => (
//           <button key={k} onClick={() => setTab(k)}
//             className={cn("rounded-full border px-3 py-1.5 text-sm font-medium",
//               tab === k ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card")}>
//             {k === "subscription" ? "Subscriptions" : k === "one_time" ? "Exam passes" : "Credits"}
//           </button>
//         ))}
//       </div>

//       <div className="mt-4 grid gap-3">
//         {filtered.map((p) => {
//           const Icon = p.kind === "subscription" ? Crown : p.kind === "credits" ? Zap : Sparkles;
//           return (
//             <div key={p.id} className="rounded-2xl border border-border bg-card p-4 shadow-soft">
//               <div className="flex items-start justify-between gap-3">
//                 <div className="flex items-center gap-2">
//                   <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-primary text-primary-foreground">
//                     <Icon className="h-4 w-4" />
//                   </div>
//                   <div>
//                     <div className="font-semibold">{p.name}</div>
//                     {p.description && <div className="text-xs text-muted-foreground">{p.description}</div>}
//                   </div>
//                 </div>
//                 <div className="text-right">
//                   <div className="text-xl font-bold">{formatINR(p.amount_paise)}</div>
//                   {p.interval && <div className="text-xs text-muted-foreground">/ {p.interval}</div>}
//                 </div>
//               </div>
//               {p.features?.length > 0 && (
//                 <ul className="mt-3 space-y-1">
//                   {p.features.map((f, i) => (
//                     <li key={i} className="flex gap-2 text-sm">
//                       <Check className="h-4 w-4 shrink-0 text-primary" /> {f}
//                     </li>
//                   ))}
//                 </ul>
//               )}
//               <Button className="mt-3 w-full" onClick={() => toast.info("Payment coming soon!")}>
//                 {p.kind === "subscription" ? "Subscribe" : "Buy"}
//               </Button>
//             </div>
//           );
//         })}
//         {filtered.length === 0 && (
//           <p className="text-sm text-muted-foreground text-center py-8">No plans configured yet.</p>
//         )}
//       </div>
//     </div>
//   );
// }




import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useEntitlements } from "@/hooks/useEntitlements";
import { billingApi } from "@/integrations/api";
import { cn } from "@/lib/utils";
import { Check, Crown, Sparkles, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

interface Plan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  kind: "subscription" | "one_time" | "credits";
  amount_paise: number;
  currency: string;
  interval: string | null;
  features: string[];
  entitlements: Record<string, unknown>;
  sort_order: number;
  active: boolean;
}

const formatINR = (paise: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(paise / 100);

export default function Pricing() {
  const { user } = useAuth();
  const { ent } = useEntitlements();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [tab, setTab] = useState<"subscription" | "one_time" | "credits">("subscription");

  useEffect(() => {
    billingApi.getPlans().then((data) => {
      setPlans((data ?? []).filter((p: Plan) => p.active !== false));
    }).catch(() => {});
  }, []);

  const filtered = plans.filter((p) => p.kind === tab);

  return (
    <div className="px-5 pt-8 pb-24 safe-top">
      <h1 className="text-2xl font-bold">Upgrade</h1>
      <p className="mt-1 text-sm text-muted-foreground">All prices in INR, GST inclusive.</p>

      <div className="mt-3 rounded-2xl border border-border bg-card p-3 text-sm">
        <span className="font-semibold capitalize">{ent.tier}</span> tier ·
        {" "}{ent.ai_credits} credits ·
        {" "}{ent.exam_passes.length} pass{ent.exam_passes.length === 1 ? "" : "es"}
      </div>

      <div className="mt-4 flex gap-2">
        {(["subscription", "one_time", "credits"] as const).map((k) => (
          <button key={k} onClick={() => setTab(k)}
            className={cn("rounded-full border px-3 py-1.5 text-sm font-medium",
              tab === k ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card")}>
            {k === "subscription" ? "Subscriptions" : k === "one_time" ? "Exam passes" : "Credits"}
          </button>
        ))}
      </div>

      <div className="mt-4 grid gap-3">
        {filtered.map((p) => {
          const Icon = p.kind === "subscription" ? Crown : p.kind === "credits" ? Zap : Sparkles;
          return (
            <div key={p.id} className="rounded-2xl border border-border bg-card p-4 shadow-soft">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-primary text-primary-foreground">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="font-semibold">{p.name}</div>
                    {p.description && <div className="text-xs text-muted-foreground">{p.description}</div>}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xl font-bold">{formatINR(p.amount_paise)}</div>
                  {p.interval && <div className="text-xs text-muted-foreground">/ {p.interval}</div>}
                </div>
              </div>
              {p.features?.length > 0 && (
                <ul className="mt-3 space-y-1">
                  {p.features.map((f, i) => (
                    <li key={i} className="flex gap-2 text-sm">
                      <Check className="h-4 w-4 shrink-0 text-primary" /> {f}
                    </li>
                  ))}
                </ul>
              )}
              <Button className="mt-3 w-full" onClick={() => toast.info("Payment coming soon!")}>
                {p.kind === "subscription" ? "Subscribe" : "Buy"}
              </Button>
            </div>
          );
        })}
        {filtered.length === 0 && (
          <p className="text-sm text-muted-foreground text-center py-8">No plans configured yet.</p>
        )}
      </div>
    </div>
  );
}