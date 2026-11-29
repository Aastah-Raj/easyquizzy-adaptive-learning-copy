// Central API client — web version (Vite)
//
// Which backend does it talk to?
//   - By default: the live production backends. The NEW one is tried first; if it does not answer
//     (network error or 502 / 503 / 504, e.g. suspended or crashed) the same request is retried on the OLD one.
//     Both backends must use the same database and the same JWT secret key.
//   - For local testing: create a file named .env.local in the project root with
//         VITE_API_URL=http://localhost:8091
//     and restart `npm run dev`. .env.local is NOT deployed, so production
//     always uses the defaults below. When VITE_API_URL is set there is NO failover
//     (a local test never touches the live servers).
//
// CHANGES in this version (everything else is exactly as before):
//   * two servers with automatic failover (see above)
//   * localStorage access is wrapped in try/catch (private mode / blocked storage / broken JSON no longer crash the app)
//   * quizApi.start takes optional filters { subject, grade, chapter }
//   * quizApi.catalog / history / attempt (new)
//   * gkApi.history / set (new)
//   * battleApi.cancel (new)

// NEW backend (primary) and OLD backend (backup)
const PRODUCTION_URL = "https://easyquizzy-backend-t4a4.onrender.com";
const BACKUP_URL = "https://easyquizzy-backend.onrender.com";

const ENV_URL = ((import.meta.env.VITE_API_URL as string | undefined) || "").trim().replace(/\/+$/, "");

// Local test (env set): only that server. Otherwise: new first, old as backup.
const BASES: string[] = ENV_URL ? [ENV_URL] : [PRODUCTION_URL, BACKUP_URL];

// Kept for any other file that imports it
const BASE_URL = BASES[0];
export { BASE_URL };

// ─── Failover between the two servers ─────────────────────
const GATEWAY_ERRORS = new Set([502, 503, 504]); // sleeping / suspended / crashed service
const STICKY_MS = 5 * 60_000; // after switching to the backup, try the primary again after 5 minutes
let activeIdx = 0;
let activeSince = 0;

function startIndex(): number {
  if (activeIdx !== 0 && Date.now() - activeSince > STICKY_MS) activeIdx = 0;
  return activeIdx;
}

// Same as fetch(BASE_URL + path, init) but tries the next server when one does not answer.
// - A timeout (AbortError) is NOT retried: the same timer covers the whole call.
// - Any normal answer (200, 400, 401, 404, ...) is returned as it is: that is the server's real answer.
// - If every server fails, the last answer (or the last network error) is returned / thrown.
async function fetchWithFailover(path: string, init: RequestInit): Promise<Response> {
  const n = BASES.length;
  const start = startIndex();
  let lastErr: any = null;
  let lastRes: Response | null = null;

  for (let i = 0; i < n; i++) {
    const idx = (start + i) % n;
    try {
      const res = await fetch(`${BASES[idx]}${path}`, init);
      if (GATEWAY_ERRORS.has(res.status) && i < n - 1) {
        lastRes = res;
        continue; // try the next server
      }
      if (idx !== activeIdx) {
        activeIdx = idx;
        activeSince = Date.now();
      }
      return res;
    } catch (e: any) {
      if (e?.name === "AbortError") throw e;
      lastErr = e; // network error: try the next server
    }
  }

  if (lastRes) return lastRes;
  throw lastErr ?? new Error("Network request failed");
}

// ─── Timeouts ─────────────────────────────────────────────
// Render free plan services sleep when idle. A cold start takes up to ~2 min,
// and the backend itself waits for the Admin Console to wake up, so calls that
// fetch questions get a much longer timeout than normal calls.
const DEFAULT_TIMEOUT_MS = 60_000;
const SLOW_TIMEOUT_MS = 150_000;

// ─── Token Management ─────────────────────────────────────
export function getToken(): string | null {
  try {
    return localStorage.getItem("access_token");
  } catch {
    return null;
  }
}

export function setToken(token: string) {
  try {
    localStorage.setItem("access_token", token);
  } catch {
    /* storage blocked or full: the session just will not be remembered */
  }
}

export function removeToken() {
  try {
    localStorage.removeItem("access_token");
    localStorage.removeItem("current_user");
  } catch {
    /* ignore */
  }
}

export function getUser() {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem("current_user");
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    // broken data: throw it away instead of crashing the app
    try {
      localStorage.removeItem("current_user");
    } catch {
      /* ignore */
    }
    return null;
  }
}

export function setUser(user: any) {
  try {
    localStorage.setItem("current_user", JSON.stringify(user));
  } catch {
    /* ignore */
  }
}

// ─── Base Fetch ───────────────────────────────────────────
async function apiFetch(
  path: string,
  options: RequestInit = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS
) {
  const token = getToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let res: Response;
    try {
      // tries the new server first, then the old one if the first does not answer
      res = await fetchWithFailover(path, {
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
    let text = "";
    try {
      text = await res.text();
    } catch (e: any) {
      if (e?.name === "AbortError") {
        throw new Error("Server is taking too long to respond. Please try again in a minute.");
      }
      throw new Error("Network error. Please check your internet connection and try again.");
    }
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

  googleUrl: () =>
    apiFetch("/auth/google/url"),

  googleCallback: (code: string) =>
    apiFetch("/auth/google/callback", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),

  me: () =>
    apiFetch("/auth/me?token=" + getToken()),

  signout: () => {
    removeToken();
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

// ─── Recommendations APIs ─────────────────────────────────
export const recommendationsApi = {
  get: (kind?: string, limit = 3) =>
    apiFetch(`/recommendations/?${kind ? `kind=${kind}&` : ""}limit=${limit}`),
};

// ─── Billing APIs (public — no admin auth required) ───────
export const billingApi = {
  getPlans: () => apiFetch("/billing/plans"),
};