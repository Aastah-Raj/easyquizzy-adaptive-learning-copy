import { authApi, getToken, getUser, removeToken, setToken, setUser } from "@/integrations/api";
import { createContext, ReactNode, useContext, useEffect, useState } from "react";

type AppRole = "user" | "premium" | "pro" | "admin" | "institution_admin";

interface AppUser {
  id: string;
  email: string;
  display_name: string;
  onboarded: boolean;
  target_exams: string[];
  ui_mode: string;
  avatar_url: string | null;
  roles: AppRole[];
  is_guest: boolean;
}

interface AuthContextValue {
  user: AppUser | null;
  loading: boolean;
  roles: AppRole[];
  isAdmin: boolean;
  signOut: () => Promise<void>;
  // Keep session for compatibility
  session: { user: AppUser } | null;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Check if token exists in localStorage
    const token = getToken();
    const savedUser = getUser();

    if (token && savedUser) {
      setUserState(savedUser);
      setLoading(false);

      // Verify token is still valid
      authApi.me().then((data) => {
        setUserState(data);
        setUser(data);
      }).catch(() => {
        removeToken();
        setUserState(null);
      });
    } else {
      setLoading(false);
    }
  }, []);

  async function signOut() {
    await authApi.signout();
    removeToken();
    setUserState(null);
  }

  const roles = (user?.roles ?? []) as AppRole[];

  const value: AuthContextValue = {
    user,
    loading,
    roles,
    isAdmin: roles.includes("admin"),
    signOut,
    session: user ? { user } : null,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

// Helper to save user after login/signup
export function saveAuthResponse(response: { access_token: string; user: AppUser }) {
  setToken(response.access_token);
  setUser(response.user);
}