import { useEffect, useState } from "react";
import { authApi, getToken, getUser, removeToken, setToken, setUser } from "../lib/api";

interface User {
  id: string;
  email: string;
  display_name: string | null;
  roles: string[];
  onboarded: boolean;
  target_exams: string[];
  ui_mode: string;
  avatar_url: string | null;
  is_guest: boolean;
}

interface AuthState {
  user: User | null;
  roles: string[];
  isAdmin: boolean;
  loading: boolean;
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

export function useAuth(): AuthState {
  const [user, setUserState] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = async () => {
    try {
      const token = await getToken();
      if (!token) {
        setUserState(null);
        setLoading(false);
        return;
      }
      const data = await authApi.me();
      await setUser(data);
      setUserState(data as User);
    } catch {
      await removeToken();
      setUserState(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Pehle cached user load karo (fast)
    getUser().then((cached) => {
      if (cached) setUserState(cached);
    });
    // Phir fresh data fetch karo
    refreshUser();
  }, []);

  const signOut = async () => {
    await removeToken();
    setUserState(null);
  };

  const roles = user?.roles ?? [];
  const isAdmin = roles.includes("admin");

  return { user, roles, isAdmin, loading, signOut, refreshUser };
}