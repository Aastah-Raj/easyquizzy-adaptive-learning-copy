// import { Button } from "@/components/ui/button";
// import { Input } from "@/components/ui/input";
// import { Label } from "@/components/ui/label";
// import { Switch } from "@/components/ui/switch";
// import { useAuth } from "@/hooks/useAuth";
// import { useEntitlements } from "@/hooks/useEntitlements";
// import { useStats } from "@/hooks/useStats";
// import { profileApi } from "@/integrations/api";
// import { Award, Crown, Flame, Loader2, LogOut, Settings, ShoppingBag, Sparkles, Trophy, Users, Zap } from "lucide-react";
// import { useEffect, useState } from "react";
// import { useNavigate } from "react-router-dom";
// import { toast } from "sonner";

// interface Profile {
//   display_name: string | null;
//   ui_mode: "standard" | "gamified";
//   target_exams: string[] | null;
// }

// export default function Profile() {
//   const { user, signOut, roles } = useAuth();
//   const navigate = useNavigate();
//   const [profile, setProfile] = useState<Profile | null>(null);
//   const [name, setName] = useState("");
//   const [gamified, setGamified] = useState(false);
//   const [busy, setBusy] = useState(false);
//   const { stats } = useStats();
//   const { ent, isPremium } = useEntitlements();
//   const [badges, setBadges] = useState<{ name: string; description: string; icon: string; earned_at: string }[]>([]);

//   useEffect(() => {
//     if (!user) return;
//     profileApi.getBadges().then((data) => {
//       setBadges(data ?? []);
//     }).catch(() => {});
//   }, [user]);

//   useEffect(() => {
//     if (!user) return;
//     profileApi.get().then((data) => {
//       if (!data) return;
//       setProfile(data as Profile);
//       setName(data.display_name ?? "");
//       setGamified(data.ui_mode === "gamified");
//     }).catch(() => {});
//   }, [user]);

//   async function save() {
//     if (!user) return;
//     setBusy(true);
//     const ui_mode = gamified ? "gamified" : "standard";
//     try {
//       await profileApi.update(name, ui_mode);
//       document.documentElement.dataset.uiMode = ui_mode;
//       toast.success("Saved");
//     } catch (err: unknown) {
//       const msg = err instanceof Error ? err.message : "Save failed";
//       toast.error(msg);
//     } finally {
//       setBusy(false);
//     }
//   }

//   async function handleSignOut() {
//     await signOut();
//     navigate("/", { replace: true });
//   }

//   const isAdmin = roles.includes("admin");

//   return (
//     <div className="px-5 pt-8 safe-top">
//       <h1 className="text-2xl font-bold">Profile</h1>
//       <p className="mt-1 text-sm text-muted-foreground">{user?.email ?? "Guest"}</p>

//       {roles.length > 0 && (
//         <div className="mt-3 flex flex-wrap gap-1.5">
//           {roles.map((r) => (
//             <span key={r} className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-secondary-foreground">
//               {r}
//             </span>
//           ))}
//         </div>
//       )}

//       <div className="mt-6 grid grid-cols-3 gap-2">
//         <Stat icon={Zap} label="XP" value={stats?.xp ?? 0} />
//         <Stat icon={Flame} label="Streak" value={stats?.current_streak ?? 0} />
//         <Stat icon={Trophy} label="Level" value={stats?.level ?? 1} />
//       </div>

//       <div className="mt-6">
//         <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
//           <Award className="h-4 w-4" /> Badges {badges.length > 0 && `(${badges.length})`}
//         </h2>
//         {badges.length === 0 ? (
//           <div className="rounded-2xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
//             Take your first quiz to earn badges.
//           </div>
//         ) : (
//           <div className="grid grid-cols-2 gap-2">
//             {badges.map((b) => (
//               <div key={b.name} className="rounded-2xl border border-border bg-card p-3">
//                 <Award className="h-5 w-5 text-primary" />
//                 <div className="mt-1.5 font-semibold text-sm">{b.name}</div>
//                 <div className="text-xs text-muted-foreground">{b.description}</div>
//               </div>
//             ))}
//           </div>
//         )}
//       </div>

//       <div className="mt-6 grid gap-4">
//         <div className="grid gap-1.5">
//           <Label htmlFor="name">Display name</Label>
//           <Input id="name" value={name} onChange={(e) => setName(e.target.value)} />
//         </div>

//         <div className="flex items-center justify-between rounded-2xl border border-border bg-card p-4">
//           <div>
//             <div className="font-semibold">Gamified mode</div>
//             <div className="text-xs text-muted-foreground">Brighter colors, rounder corners.</div>
//           </div>
//           <Switch checked={gamified} onCheckedChange={setGamified} />
//         </div>

//         {profile?.target_exams && profile.target_exams.length > 0 && (
//           <div className="rounded-2xl border border-border bg-card p-4">
//             <div className="font-semibold">Target exams</div>
//             <div className="mt-2 flex flex-wrap gap-1.5">
//               {profile.target_exams.map((e) => (
//                 <span key={e} className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium">{e}</span>
//               ))}
//             </div>
//           </div>
//         )}

//         <Button onClick={save} disabled={busy}>
//           {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Save changes
//         </Button>

//         <Button variant={isPremium ? "outline" : "default"} onClick={() => navigate("/app/pricing")}>
//           <Crown className="mr-2 h-4 w-4" />
//           {isPremium ? `${ent.tier} member · Manage` : "Upgrade"}
//         </Button>

//         {/* Admin Panel — sirf admin role wale ko dikhega */}
//         {isAdmin && (
//           <div className="rounded-2xl border border-primary/30 bg-primary/5 p-4 space-y-2">
//             <p className="text-xs font-semibold uppercase tracking-wider text-primary mb-3">
//               Admin Panel
//             </p>
//             <Button variant="outline" className="w-full justify-start" onClick={() => navigate("/admin/generate")}>
//               <Sparkles className="mr-2 h-4 w-4 text-primary" /> AI Question Generation
//             </Button>
//             <Button variant="outline" className="w-full justify-start" onClick={() => navigate("/admin/cohorts")}>
//               <Users className="mr-2 h-4 w-4 text-primary" /> Cohort Dashboard
//             </Button>
//             <Button variant="outline" className="w-full justify-start" onClick={() => navigate("/admin/plans")}>
//               <Settings className="mr-2 h-4 w-4 text-primary" /> Billing Plans
//             </Button>
//             <Button variant="outline" className="w-full justify-start" onClick={() => navigate("/admin/recommendations")}>
//               <ShoppingBag className="mr-2 h-4 w-4 text-primary" /> Recommendations
//             </Button>
//           </div>
//         )}

//         <Button variant="outline" onClick={handleSignOut}>
//           <LogOut className="mr-2 h-4 w-4" /> Sign out
//         </Button>
//       </div>
//     </div>
//   );
// }

// function Stat({ icon: Icon, label, value }: { icon: any; label: string; value: number | string }) {
//   return (
//     <div className="rounded-2xl border border-border bg-card p-3 text-center">
//       <Icon className="mx-auto h-5 w-5 text-primary" />
//       <div className="mt-1 text-lg font-bold">{value}</div>
//       <div className="text-xs text-muted-foreground">{label}</div>
//     </div>
//   );
// }


import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/hooks/useAuth";
import { useEntitlements } from "@/hooks/useEntitlements";
import { useStats } from "@/hooks/useStats";
import { profileApi } from "@/integrations/api";
import { Award, Crown, Flame, Loader2, LogOut, Trophy, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

interface Profile {
  display_name: string | null;
  ui_mode: "standard" | "gamified";
  target_exams: string[] | null;
}

export default function Profile() {
  const { user, signOut, roles } = useAuth();
  const navigate = useNavigate();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [name, setName] = useState("");
  const [gamified, setGamified] = useState(false);
  const [busy, setBusy] = useState(false);
  const { stats } = useStats();
  const { ent, isPremium } = useEntitlements();
  const [badges, setBadges] = useState<{ name: string; description: string; icon: string; earned_at: string }[]>([]);

  useEffect(() => {
    if (!user) return;
    profileApi.getBadges().then((data) => {
      setBadges(data ?? []);
    }).catch(() => {});
  }, [user]);

  useEffect(() => {
    if (!user) return;
    profileApi.get().then((data) => {
      if (!data) return;
      setProfile(data as Profile);
      setName(data.display_name ?? "");
      setGamified(data.ui_mode === "gamified");
    }).catch(() => {});
  }, [user]);

  async function save() {
    if (!user) return;
    setBusy(true);
    const ui_mode = gamified ? "gamified" : "standard";
    try {
      await profileApi.update(name, ui_mode);
      document.documentElement.dataset.uiMode = ui_mode;
      toast.success("Saved");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Save failed";
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    await signOut();
    navigate("/", { replace: true });
  }

  return (
    <div className="px-5 pt-8 safe-top">
      <h1 className="text-2xl font-bold">Profile</h1>
      <p className="mt-1 text-sm text-muted-foreground">{user?.email ?? "Guest"}</p>

      {roles.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {roles.map((r) => (
            <span key={r} className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-secondary-foreground">
              {r}
            </span>
          ))}
        </div>
      )}

      <div className="mt-6 grid grid-cols-3 gap-2">
        <Stat icon={Zap} label="XP" value={stats?.xp ?? 0} />
        <Stat icon={Flame} label="Streak" value={stats?.current_streak ?? 0} />
        <Stat icon={Trophy} label="Level" value={stats?.level ?? 1} />
      </div>

      <div className="mt-6">
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
          <Award className="h-4 w-4" /> Badges {badges.length > 0 && `(${badges.length})`}
        </h2>
        {badges.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
            Take your first quiz to earn badges.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {badges.map((b) => (
              <div key={b.name} className="rounded-2xl border border-border bg-card p-3">
                <Award className="h-5 w-5 text-primary" />
                <div className="mt-1.5 font-semibold text-sm">{b.name}</div>
                <div className="text-xs text-muted-foreground">{b.description}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mt-6 grid gap-4">
        <div className="grid gap-1.5">
          <Label htmlFor="name">Display name</Label>
          <Input id="name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>

        <div className="flex items-center justify-between rounded-2xl border border-border bg-card p-4">
          <div>
            <div className="font-semibold">Gamified mode</div>
            <div className="text-xs text-muted-foreground">Brighter colors, rounder corners.</div>
          </div>
          <Switch checked={gamified} onCheckedChange={setGamified} />
        </div>

        {profile?.target_exams && profile.target_exams.length > 0 && (
          <div className="rounded-2xl border border-border bg-card p-4">
            <div className="font-semibold">Target exams</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {profile.target_exams.map((e) => (
                <span key={e} className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium">{e}</span>
              ))}
            </div>
          </div>
        )}

        <Button onClick={save} disabled={busy}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Save changes
        </Button>

        <Button variant={isPremium ? "outline" : "default"} onClick={() => navigate("/app/pricing")}>
          <Crown className="mr-2 h-4 w-4" />
          {isPremium ? `${ent.tier} member · Manage` : "Upgrade"}
        </Button>

        <Button variant="outline" onClick={handleSignOut}>
          <LogOut className="mr-2 h-4 w-4" /> Sign out
        </Button>
      </div>
    </div>
  );
}

function Stat({ icon: Icon, label, value }: { icon: any; label: string; value: number | string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-3 text-center">
      <Icon className="mx-auto h-5 w-5 text-primary" />
      <div className="mt-1 text-lg font-bold">{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}