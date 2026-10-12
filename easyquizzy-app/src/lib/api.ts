// Central API client for React Native app
// Change ENVIRONMENT below to switch between local testing and production
//
// CHANGES in this version (everything else is exactly as before):
//   * ENVIRONMENT = "local", URLS.local = http://localhost:8091
//   * battleApi.cancel (new), old commented-out code removed

import AsyncStorage from "@react-native-async-storage/async-storage";

// ─── SWITCH THIS LINE TO CHANGE ENVIRONMENT ───────────────
const ENVIRONMENT: "local" | "production" = "local";
// ────────────────────────────────────────────────────────

const URLS = {
  local: "http://localhost:8091",
  production: "https://easyquizzy-backend.onrender.com",
};

export const BASE_URL = URLS[ENVIRONMENT];

// ─── Timeouts ─────────────────────────────────────────────
// Render free plan services sleep when idle. A cold start takes up to ~2 min,
// and the backend itself waits for the Admin Console to wake up, so calls that
// fetch questions get a much longer timeout than normal calls.
const DEFAULT_TIMEOUT_MS = 60_000;
const SLOW_TIMEOUT_MS = 150_000;

// ─── Token Management ─────────────────────────────────────
export async function getToken(): Promise<string | null> {
  return await AsyncStorage.getItem("access_token");
}

export async function setToken(token: string) {
  await AsyncStorage.setItem("access_token", token);
}

export async function removeToken() {
  await AsyncStorage.removeItem("access_token");
  await AsyncStorage.removeItem("current_user");
}

export async function getUser() {
  const raw = await AsyncStorage.getItem("current_user");
  return raw ? JSON.parse(raw) : null;
}

export async function setUser(user: any) {
  await AsyncStorage.setItem("current_user", JSON.stringify(user));
}

// ─── Base Fetch ───────────────────────────────────────────
async function apiFetch(
  path: string,
  options: RequestInit = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS
) {
  const token = await getToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "ngrok-skip-browser-warning": "true",
    ...(options.headers as Record<string, string>),
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let res: Response;
    try {
      res = await fetch(`${BASE_URL}${path}`, {
        ...options,
        headers,
        signal: controller.signal,
      });
    } catch (e: any) {
      if (e?.name === "AbortError") {
        throw new Error("Server is taking too long to respond. Please try again in a minute.");
      }
      throw new Error("Network error. Please check your internet connection and try again.");
    }

    // Read as text first: Render's 502/503 pages are HTML, not JSON,
    // so calling res.json() directly would crash with a JSON parse error.
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }

    if (!res.ok) {
      const detail = data && typeof data.detail === "string" ? data.detail : null;
      if (detail) throw new Error(detail);
      if (res.status === 502 || res.status === 503 || res.status === 504) {
        throw new Error("Server is waking up. Please try again in a minute.");
      }
      throw new Error(`Request failed (${res.status})`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

// ─── Auth APIs ────────────────────────────────────────────
export const authApi = {
  signup: (email: string, password: string, display_name: string) =>
    apiFetch("/auth/signup", {
      method: "POST",
      body: JSON.stringify({ email, password, display_name }),
    }),

  signin: (email: string, password: string) =>
    apiFetch("/auth/signin", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  guest: () =>
    apiFetch("/auth/guest", { method: "POST" }),

  googleSignIn: (code: string, redirect_uri: string) =>
    apiFetch("/auth/google/callback", {
      method: "POST",
      body: JSON.stringify({ code, redirect_uri }),
    }),

  forgotPassword: (email: string) =>
    apiFetch("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),

  resetPassword: (email: string, otp: string, new_password: string) =>
    apiFetch("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ email, otp, new_password }),
    }),

  me: async () => {
    const token = await getToken();
    return apiFetch("/auth/me?token=" + token);
  },

  signout: async () => {
    await removeToken();
    return apiFetch("/auth/signout", { method: "POST" });
  },
};

// ─── Profile APIs ─────────────────────────────────────────
export const profileApi = {
  get: () => apiFetch("/profile/"),

  onboard: (target_exams: string[], ui_mode: string) =>
    apiFetch("/profile/onboard", {
      method: "PATCH",
      body: JSON.stringify({ target_exams, ui_mode }),
    }),

  update: (display_name?: string, ui_mode?: string) =>
    apiFetch("/profile/", {
      method: "PATCH",
      body: JSON.stringify({ display_name, ui_mode }),
    }),

  getBadges: () => apiFetch("/profile/badges"),
};

// ─── Stats APIs ───────────────────────────────────────────
export const statsApi = {
  get: () => apiFetch("/stats/"),
  getEntitlements: () => apiFetch("/stats/entitlements"),
  getLeaderboard: () => apiFetch("/stats/leaderboard"),
};

// ─── Quiz APIs ────────────────────────────────────────────
export type QuizStartFilters = {
  subject?: string | null;   // subject code from the catalog, e.g. "HISTORY"
  grade?: string | null;     // class code, e.g. "G7"
  chapter?: string | null;   // chapter code, e.g. "RIVERS"
};

export const quizApi = {
  // Fetches questions from the Admin Console (may wait for it to wake up)
  start: (
    exam_type: string,
    topic: string | null,
    num_questions: number,
    duration_seconds: number,
    filters: QuizStartFilters = {}
  ) =>
    apiFetch(
      "/quiz/start",
      {
        method: "POST",
        body: JSON.stringify({
          exam_type,
          topic,
          num_questions,
          duration_seconds,
          subject: filters.subject ?? null,
          grade: filters.grade ?? null,
          chapter: filters.chapter ?? null,
        }),
      },
      SLOW_TIMEOUT_MS
    ),

  submit: (attempt_id: string, answers: any[]) =>
    apiFetch("/quiz/submit", {
      method: "POST",
      body: JSON.stringify({ attempt_id, answers }),
    }),

  // Subjects / classes / chapters that really have questions (draws the filter chips)
  catalog: () => apiFetch("/quiz/catalog", {}, SLOW_TIMEOUT_MS),

  // This user's finished tests, newest first
  history: (limit = 50, offset = 0) => apiFetch(`/quiz/history?limit=${limit}&offset=${offset}`),

  // One finished test, question by question (with the user's answers)
  attempt: (attempt_id: string) => apiFetch(`/quiz/attempt/${attempt_id}`),
};

// ─── GK APIs ─────────────────────────────────────────────
export const gkApi = {
  // Fetches today's questions from the Admin Console
  getToday: () => apiFetch("/gk/today", {}, SLOW_TIMEOUT_MS),

  submit: (set_id: string, answers: { question_id: string; selected_index: number }[]) =>
    apiFetch("/gk/submit", {
      method: "POST",
      body: JSON.stringify({ set_id, answers }),
    }),

  // Past Daily GK sets this user played
  history: () => apiFetch("/gk/history"),

  // One past Daily GK set with the user's answers
  set: (set_id: string) => apiFetch(`/gk/set/${set_id}`),
};

// ─── Battle APIs ──────────────────────────────────────────
export const battleApi = {
  // Fetches questions from the Admin Console when a room is created
  join: (topic: string, difficulty: number, num_questions: number) =>
    apiFetch(
      "/battle/join",
      {
        method: "POST",
        body: JSON.stringify({ topic, difficulty, num_questions }),
      },
      SLOW_TIMEOUT_MS
    ),

  getRoom: (room_id: string) => apiFetch(`/battle/${room_id}`),

  answer: (room_id: string, question_idx: number, selected_index: number, time_ms: number) =>
    apiFetch("/battle/answer", {
      method: "POST",
      body: JSON.stringify({ room_id, question_idx, selected_index, time_ms }),
    }),

  // Host leaves while still waiting for an opponent
  cancel: (room_id: string) =>
    apiFetch("/battle/cancel", { method: "POST", body: JSON.stringify({ room_id }) }),
};

// ─── Billing APIs (public) ─────────────────────────────────
export const billingApi = {
  getPlans: () => apiFetch("/billing/plans"),
};