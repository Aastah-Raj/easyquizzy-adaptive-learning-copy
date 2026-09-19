import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveAuthResponse, useAuth } from "@/hooks/useAuth";
import { authApi } from "@/integrations/api";
import { Brain, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";

export default function Auth() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [mode, setMode] = useState<"signup" | "signin">(
    params.get("mode") === "signin" ? "signin" : "signup",
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user) navigate("/app", { replace: true });
  }, [user, navigate]);

  // Handle Google OAuth callback
  useEffect(() => {
    const code = params.get("code");
    if (code) {
      setBusy(true);
      authApi.googleCallback(code).then((res) => {
        saveAuthResponse(res);
        window.location.href = "/app";
      }).catch((err) => {
        toast.error(err.message);
        setBusy(false);
      });
    }
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      let res;
      if (mode === "signup") {
        res = await authApi.signup(email, password, displayName);
        toast.success("Account created — welcome!");
      } else {
        res = await authApi.signin(email, password);
        toast.success("Welcome back!");
      }
      saveAuthResponse(res);
      // Redirect based on onboarded status — full reload zaroori hai taaki
      // AuthProvider ka context localStorage se naya token/user pick kare
      if (!res.user.onboarded) {
        window.location.href = "/onboarding";
      } else {
        window.location.href = "/app";
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Something went wrong";
      toast.error(msg);
      setBusy(false);
    }
  }

  async function handleGoogle() {
    setBusy(true);
    try {
      const { url } = await authApi.googleUrl();
      window.location.href = url;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Google login failed";
      toast.error(msg);
      setBusy(false);
    }
  }

  async function handleGuest() {
    setBusy(true);
    try {
      const res = await authApi.guest();
      saveAuthResponse(res);
      toast.success("Signed in as guest");
      // Full reload zaroori hai taaki AuthProvider naya guest token pick kare
      window.location.href = "/app";
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Guest mode failed";
      toast.error(msg);
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-6 py-8 safe-top">
      <Link to="/" className="mb-8 flex items-center gap-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-primary text-primary-foreground">
          <Brain className="h-4 w-4" />
        </div>
        <span className="font-semibold">EasyQuizzy</span>
      </Link>

      <h1 className="text-2xl font-bold">
        {mode === "signup" ? "Create your account" : "Welcome back"}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {mode === "signup"
          ? "Start practicing with adaptive AI quizzes in seconds."
          : "Sign in to continue your streak."}
      </p>

      <form onSubmit={handleSubmit} className="mt-6 grid gap-4">
        {mode === "signup" && (
          <div className="grid gap-1.5">
            <Label htmlFor="name">Name</Label>
            <Input
              id="name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Your name"
              autoComplete="name"
            />
          </div>
        )}
        <div className="grid gap-1.5">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={6}
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
          />
        </div>
        <Button type="submit" size="lg" disabled={busy}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {mode === "signup" ? "Create account" : "Sign in"}
        </Button>
      </form>

      <div className="my-6 flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        OR
        <span className="h-px flex-1 bg-border" />
      </div>

      <div className="grid gap-2">
        <Button variant="outline" size="lg" onClick={handleGoogle} disabled={busy}>
          Continue with Google
        </Button>
        <Button variant="ghost" size="lg" onClick={handleGuest} disabled={busy}>
          Continue as guest
        </Button>
      </div>

      <p className="mt-8 text-center text-sm text-muted-foreground">
        {mode === "signup" ? "Already have an account? " : "New here? "}
        <button
          type="button"
          onClick={() => setMode(mode === "signup" ? "signin" : "signup")}
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          {mode === "signup" ? "Sign in" : "Create one"}
        </button>
      </p>
    </div>
  );
}