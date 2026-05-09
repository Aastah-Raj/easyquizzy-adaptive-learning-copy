import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Brain, Trophy, Newspaper, Sparkles } from "lucide-react";

const features = [
  { icon: Brain, title: "Adaptive AI exams", desc: "Questions that match your level, in real time." },
  { icon: Trophy, title: "Live multiplayer", desc: "Battle friends or matched opponents in 1v1 quizzes." },
  { icon: Newspaper, title: "Daily GK", desc: "Fresh current-affairs MCQs auto-generated every day." },
  { icon: Sparkles, title: "AI explanations", desc: "Understand the why, not just the answer." },
];

export default function Landing() {
  return (
    <div className="min-h-dvh bg-background">
      <header className="bg-gradient-hero px-6 pb-16 pt-12 text-primary-foreground safe-top">
        <div className="mx-auto flex w-full max-w-md flex-col gap-6">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/20 backdrop-blur">
              <Brain className="h-5 w-5" />
            </div>
            <span className="text-lg font-semibold tracking-tight">EasyQuizzy</span>
          </div>
          <h1 className="text-4xl font-bold leading-tight">
            Master any exam with adaptive AI quizzes.
          </h1>
          <p className="text-base text-primary-foreground/85">
            UPSC, SSC, banking, GRE, coding interviews and more — practice smarter,
            track mastery, and battle friends in real time.
          </p>
          <div className="flex flex-col gap-3 pt-2">
            <Button asChild size="lg" className="bg-white text-primary hover:bg-white/90">
              <Link to="/auth">Get started — free</Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="border-white/40 bg-transparent text-primary-foreground hover:bg-white/10 hover:text-primary-foreground">
              <Link to="/auth?mode=signin">I already have an account</Link>
            </Button>
          </div>
        </div>
      </header>

      <section className="mx-auto w-full max-w-md px-6 py-10">
        <h2 className="mb-4 text-xl font-semibold">Everything you need to ace it</h2>
        <ul className="grid gap-3">
          {features.map((f) => (
            <li key={f.title} className="rounded-2xl border border-border bg-card p-4 shadow-soft">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary">
                  <f.icon className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-semibold">{f.title}</h3>
                  <p className="text-sm text-muted-foreground">{f.desc}</p>
                </div>
              </div>
            </li>
          ))}
        </ul>

        <p className="mt-8 text-center text-xs text-muted-foreground">
          Free forever plan • No credit card required
        </p>
      </section>
    </div>
  );
}
