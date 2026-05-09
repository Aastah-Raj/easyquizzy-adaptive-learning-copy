import { NavLink, Outlet } from "react-router-dom";
import { Home, BookOpen, Newspaper, Swords, User } from "lucide-react";
import { cn } from "@/lib/utils";

const tabs = [
  { to: "/app", label: "Home", icon: Home, end: true },
  { to: "/app/practice", label: "Practice", icon: BookOpen },
  { to: "/app/gk", label: "Daily GK", icon: Newspaper },
  { to: "/app/multiplayer", label: "Battle", icon: Swords },
  { to: "/app/profile", label: "Profile", icon: User },
];

export default function MobileShell() {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col bg-background">
      <main className="flex-1 overflow-y-auto pb-24">
        <Outlet />
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 backdrop-blur safe-bottom">
        <div className="mx-auto flex w-full max-w-md items-stretch justify-between px-2 pt-2">
          {tabs.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  "flex flex-1 flex-col items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors",
                  isActive ? "text-primary" : "text-muted-foreground hover:text-foreground",
                )
              }
            >
              {({ isActive }) => (
                <>
                  <Icon className={cn("h-5 w-5", isActive && "stroke-[2.5]")} />
                  <span>{label}</span>
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
