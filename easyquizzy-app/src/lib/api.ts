// Central API client for React Native app
//
// WHAT CHANGED IN THIS VERSION (everything else is exactly as before):
//   1. API URL: in a DEVELOPMENT build (__DEV__) there is NO silent fallback to the production server any more.
//      If EXPO_PUBLIC_API_URL is not set, a warning is printed and every call fails with a clear message, so a local
//      test can never touch real users' data. The production fallback exists ONLY in release builds.
//      Plain http:// is accepted only in development; a release build ignores it and uses the production server.
//   2. getUser(): a broken "current_user" in storage no longer crashes the app (it is deleted and null is returned).
//   3. Token lives in expo-secure-store (Keychain / Keystore). "current_user" (display data only) stays in AsyncStorage.
//      An old token found in AsyncStorage is moved to secure storage on first read, so nobody is logged out.
//   4. Global 401 handler: onUnauthorized(cb). Any NON-auth call that gets a 401 tells the app (useAuth), which
//      then asks /auth/me at once and logs out if that is 401 too. Login / signup / verify / Google / forgot / reset /
//      check-school-code / me never fire it (their own 401/400 errors are normal answers).
//   5. authApi.signout is best-effort (errors are swallowed, 5 s wait, token is removed anyway).
//   6. examApi added (available / start use the slow timeout).
//   7. NEW: profileApi.setPhone / sendEmailCode / confirmEmail (Profile can change the phone number and the email).
//
// Which server the app talks to:
//   * every build profile in eas.json sets EXPO_PUBLIC_API_URL
//   * for local testing put  EXPO_PUBLIC_API_URL=http://<your PC's LAN IP>:8091  in a .env file
//     (plain http needs android usesCleartextTraffic for that build)
//   * release build with nothing set: the production server below
//
// No key, secret or anon key is stored in this file. Never console.log a token or a password.

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

const PRODUCTION_URL = "https://easyquizzy-backend.onrender.com";

function resolveBaseUrl(): string {
  // keep this line literal: Expo only replaces process.env.EXPO_PUBLIC_* when it is written out in full
  const fromEnv = (process.env.EXPO_PUBLIC_API_URL || "").trim().replace(/\/+$/, "");
  if (fromEnv) {
    if (!__DEV__ && /^http:\/\//i.test(fromEnv)) {
      console.warn("[api] Plain http:// is only allowed in development. Using the production server.");
      return PRODUCTION_URL;
    }
    return fromEnv;
  }
  if (__DEV__) {
    console.warn(
      "[api] EXPO_PUBLIC_API_URL is not set. Put it in a .env file (for example http://<your PC's LAN IP>:8091). " +
        "In development the app does NOT fall back to the production server."
    );
    return "";
  }
  return PRODUCTION_URL;
}

export const BASE_URL = resolveBaseUrl();

// ─── Timeouts ─────────────────────────────────────────────
// Render free plan services sleep when idle. A cold start takes up to ~2 min,
// and the backend itself waits for the Admin Console to wake up, so calls that
// fetch questions (and every sign-in / sign-up call) get a much longer timeout than normal calls.
const DEFAULT_TIMEOUT_MS = 60_000;
const SLOW_TIMEOUT_MS = 150_000;
const AUTH_TIMEOUT_MS = SLOW_TIMEOUT_MS;
const SIGNOUT_TIMEOUT_MS = 5_000;

// ─── Errors ───────────────────────────────────────────────
// The message is the same text the screens already show. `kind` and `status` tell the code WHY it failed.
export class ApiError extends Error {
  kind: "network" | "timeout" | "http";
  status: number | null; // HTTP status; null when the server never answered
  constructor(message: string, kind: "network" | "timeout" | "http", status: number | null = null) {
    super(message);
    Object.setPrototypeOf(this, ApiError.prototype);
    this.name = "ApiError";
    this.kind = kind;
    this.status = status;
  }
}

// True ONLY when the server says the login is not valid: 401. Everything else keeps the person logged in:
// no network, a timeout, 400 / 403 / 404 / 409 (they mean something else, e.g. "choose your school first"),
// 429 (too many requests) and every 5xx (a sleeping Render service answers 502/503).
export function isSessionRejected(e: unknown): boolean {
  return e instanceof ApiError && e.kind === "http" && e.status === 401;
}

// "Please choose your school first." (400) - from Practice, Daily GK, Battle, Exams, ... The person has no school yet:
// open the "enter your school code" screen instead of showing an error.
export function isSchoolRequiredError(e: unknown): boolean {
  return e instanceof ApiError && e.kind === "http" && e.status === 400 && /choose your school/i.test(e.message);
}

// One place (the root layout) can react to "Please choose your school first." from ANY api call, so not every
// screen has to check for it: onSchoolRequired(cb) calls cb when the server says it; it returns a function that stops listening.
const schoolRequiredListeners = new Set<() => void>();
export function onSchoolRequired(cb: () => void): () => void {
  schoolRequiredListeners.add(cb);
  return () => {
    schoolRequiredListeners.delete(cb);
  };
}

// Same idea for 401 on a normal (non-auth) call: useAuth listens, checks /auth/me and logs out if the token is really bad.
const unauthorizedListeners = new Set<() => void>();
export function onUnauthorized(cb: () => void): () => void {
  unauthorizedListeners.add(cb);
  return () => {
    unauthorizedListeners.delete(cb);
  };
}

function fire(listeners: Set<() => void>) {
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {
      /* a listener must never break the api call */
    }
  });
}

// ─── Answers of signup / signin / verify-email / Google ───
export type SessionUser = {
  id: string;
  email: string;
  display_name: string | null;
  onboarded: boolean;
  school_id: string | null;
};
export type LoginResponse = { access_token: string; token_type: string; user: SessionUser };
export type VerificationRequired = { verification_required: true; email: string };

// true = no session yet: show the "enter the 6-digit code" screen (NO token must be saved)
export function isVerificationRequired(res: any): res is VerificationRequired {
  return !!res && res.verification_required === true;
}

// ─── Token Management ─────────────────────────────────────
const TOKEN_KEY = "access_token";
const USER_KEY = "current_user";

// Token: secure storage first. If an OLD token is still in AsyncStorage (installed before this version), it is moved
// to secure storage now and the plain copy is deleted. If secure storage is not available (web, broken keystore),
// the old AsyncStorage copy keeps working so nobody is logged out.
export async function getToken(): Promise<string | null> {
  try {
    const t = await SecureStore.getItemAsync(TOKEN_KEY);
    if (t) return t;
  } catch {
    /* fall through to the old location */
  }
  try {
    const legacy = await AsyncStorage.getItem(TOKEN_KEY);
    if (legacy) {
      try {
        await SecureStore.setItemAsync(TOKEN_KEY, legacy);
        await AsyncStorage.removeItem(TOKEN_KEY);
      } catch {
        /* could not move it: it stays where it is and works */
      }
      return legacy;
    }
  } catch {
    /* nothing readable */
  }
  return null;
}

export async function setToken(token: string) {
  try {
    await SecureStore.setItemAsync(TOKEN_KEY, token);
    try {
      await AsyncStorage.removeItem(TOKEN_KEY); // no plain copy may stay behind
    } catch {
      /* ignore */
    }
  } catch {
    // secure storage is not usable on this device: better a working login than none
    await AsyncStorage.setItem(TOKEN_KEY, token);
  }
}

export async function removeToken() {
  try {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
  } catch {
    /* ignore */
  }
  try {
    await AsyncStorage.removeItem(TOKEN_KEY);
    await AsyncStorage.removeItem(USER_KEY);
  } catch {
    /* ignore */
  }
}

export async function getUser() {
  let raw: string | null = null;
  try {
    raw = await AsyncStorage.getItem(USER_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") return parsed;
  } catch {
    /* broken JSON: handled below */
  }
  try {
    await AsyncStorage.removeItem(USER_KEY); // broken data: throw it away, /auth/me will bring a fresh copy
  } catch {
    /* ignore */
  }
  return null;
}

export async function setUser(user: any) {
  await AsyncStorage.setItem(USER_KEY, JSON.stringify(user));
}

// Saves a session ONLY if the answer really has a token. Returns false when it does not (for example when the
// server answered { verification_required: true }): then nothing is saved and the person must verify the email first.
// Screens should use setSession() from hooks/useAuth (it calls this AND updates the whole app at once).
export async function saveSession(res: any): Promise<boolean> {
  if (!res || typeof res.access_token !== "string" || !res.access_token) return false;
  await setUser(res.user ?? null); // the user first: a screen that reads the phone right now never sees a token without a user
  await setToken(res.access_token);
  return true;
}

// ─── Error text ───────────────────────────────────────────
// `detail` is a string for our own errors, but a LIST of { loc, msg, type } for FastAPI's validation errors (422).
function readDetail(data: any): string | null {
  if (!data) return null;
  const d = data.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) {
    const parts = d
      .map((item: any) => {
        const msg = typeof item?.msg === "string" ? item.msg.replace(/^Value error,\s*/i, "") : null;
        if (!msg) return null;
        const loc = Array.isArray(item.loc)
          ? item.loc.filter((x: any) => typeof x === "string" && x !== "body" && x !== "query")
          : [];
        const field = loc.length ? String(loc[loc.length - 1]) : null;
        return field ? `${field}: ${msg}` : msg;
      })
      .filter((x: string | null): x is string => !!x);
    return parts.length ? parts.join(". ") : null;
  }
  if (d && typeof d === "object" && typeof d.message === "string") return d.message;
  return null;
}

// ─── Base Fetch ───────────────────────────────────────────
// notifyUnauthorized = false for the login-type calls: a 401 there is just a wrong password / bad code, not a dead session.
export async function apiFetch(
  path: string,
  options: RequestInit = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  notifyUnauthorized: boolean = true
) {
  if (!BASE_URL) {
    throw new ApiError(
      "The API address is not set. Set EXPO_PUBLIC_API_URL in your .env file and restart the app.",
      "network"
    );
  }

  const token = await getToken();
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
      res = await fetch(`${BASE_URL}${path}`, {
        ...options,
        headers,
        signal: controller.signal,
      });
    } catch (e: any) {
      if (e?.name === "AbortError") {
        throw new ApiError("Server is taking too long to respond. Please try again in a minute.", "timeout");
      }
      throw new ApiError("Network error. Please check your internet connection and try again.", "network");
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
      // a normal call (we sent a token) was answered 401: tell useAuth, it checks /auth/me and logs out if needed
      if (res.status === 401 && token && notifyUnauthorized) fire(unauthorizedListeners);

      const detail = readDetail(data);
      if (detail && res.status === 400 && /choose your school/i.test(detail)) fire(schoolRequiredListeners);
      if (detail) throw new ApiError(detail, "http", res.status);
      if (res.status === 502 || res.status === 503 || res.status === 504) {
        throw new ApiError("Server is waking up. Please try again in a minute.", "http", res.status);
      }
      throw new ApiError(`Request failed (${res.status})`, "http", res.status);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

// Login-type calls: long timeout, and a 401 never triggers the global logout check.
const authFetch = (path: string, options: RequestInit = {}) => apiFetch(path, options, AUTH_TIMEOUT_MS, false);

// ─── Auth APIs ────────────────────────────────────────────
export const authApi = {
  // signup / signin answer { verification_required: true, email } until the email is verified,
  // and { access_token, user } once it is. school_code (optional) = the code the school gave; a WRONG code
  // is a 400 and no account is made, so check it first with checkSchoolCode().
  signup: (email: string, password: string, display_name: string, school_code?: string, phone?: string) =>
    authFetch("/auth/signup", {
      method: "POST",
      body: JSON.stringify({
        email, password, display_name,
        ...(school_code ? { school_code } : {}),
        ...(phone ? { phone } : {}),
      }),
    }),

  // Phone number verification (MSG91 SMS OTP) - a signup step, separate from the email code above.
  // The phone itself is never unique (only the email is); this just proves the student can receive texts there.
  // Profile uses the same two calls when a student adds / changes his phone (then profileApi.setPhone saves it).
  sendPhoneOtp: (phone: string) =>
    authFetch("/auth/phone/send-otp", { method: "POST", body: JSON.stringify({ phone }) }),

  verifyPhoneOtp: (phone: string, otp: string) =>
    authFetch("/auth/phone/verify-otp", { method: "POST", body: JSON.stringify({ phone, otp }) }),

  signin: (email: string, password: string) =>
    authFetch("/auth/signin", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  // 6-digit code from the email -> { access_token, user }
  verifyEmail: (email: string, otp: string) =>
    authFetch("/auth/verify-email", {
      method: "POST",
      body: JSON.stringify({ email, otp }),
    }),

  resendVerification: (email: string) =>
    authFetch("/auth/resend-verification", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),

  // id_token = what the native Google sign-in gives the app; the server checks it with Google.
  // Answers { access_token, user } (user.school_id is null for a new Google student: show the school screen).
  googleSignIn: (id_token: string) =>
    authFetch("/auth/google/id-token", {
      method: "POST",
      body: JSON.stringify({ id_token }),
    }),

  // Works without being signed in. -> { school_name }. 400 = not a valid code, 429 = too many wrong codes (wait a while).
  checkSchoolCode: (code: string) =>
    authFetch("/auth/check-school-code", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),

  forgotPassword: (email: string) =>
    authFetch("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),

  resetPassword: (email: string, otp: string, new_password: string) =>
    authFetch("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ email, otp, new_password }),
    }),

  // The token goes in the Authorization header (apiFetch adds it), never in the URL.
  // Answers the user incl. school_id and school_name. A 401 here is handled by useAuth itself (no global callback).
  me: () => authFetch("/auth/me"),

  // Best effort: the server keeps no session (stateless), so a failing call must never stop the sign-out.
  signout: async () => {
    try {
      await apiFetch("/auth/signout", { method: "POST" }, SIGNOUT_TIMEOUT_MS, false);
    } catch {
      /* ignore */
    }
    await removeToken();
  },
};

// ─── Profile APIs ─────────────────────────────────────────
export const profileApi = {
  // -> { display_name, ui_mode, target_exams, onboarded, avatar_url, school_id, phone, phone_verified }
  get: () => apiFetch("/profile/"),

  // school_code (optional): only used if the student has no school yet; ignored otherwise.
  onboard: (target_exams: string[], ui_mode: string, school_code?: string) =>
    apiFetch("/profile/onboard", {
      method: "PATCH",
      body: JSON.stringify({ target_exams, ui_mode, ...(school_code ? { school_code } : {}) }),
    }),

  // Adds or CHANGES the school (the join code is always needed): -> { success, school_id, school_name, changed }.
  // 400 = wrong code, 429 = too many wrong codes.
  setSchool: (school_code: string) =>
    apiFetch("/profile/school", {
      method: "PATCH",
      body: JSON.stringify({ school_code }),
    }),

  update: (display_name?: string, ui_mode?: string) =>
    apiFetch("/profile/", {
      method: "PATCH",
      body: JSON.stringify({ display_name, ui_mode }),
    }),

  // Saves a phone number that has JUST passed the SMS check (authApi.sendPhoneOtp, then authApi.verifyPhoneOtp).
  // -> { success, phone, phone_verified }
  setPhone: (phone: string) =>
    apiFetch("/profile/phone", {
      method: "PATCH",
      body: JSON.stringify({ phone }),
    }),

  // Changing the email: 1) sendEmailCode mails a 6-digit code to the NEW address, 2) confirmEmail changes it.
  // confirmEmail -> { success, email }. 400 = email already used / wrong code / Google account, 429 = too many tries.
  sendEmailCode: (email: string) =>
    apiFetch("/profile/email/send-code", {
      method: "POST",
      body: JSON.stringify({ email }),
    }),

  confirmEmail: (email: string, otp: string) =>
    apiFetch("/profile/email/confirm", {
      method: "POST",
      body: JSON.stringify({ email, otp }),
    }),

  getBadges: () => apiFetch("/profile/badges"),
};

// ─── Stats APIs ───────────────────────────────────────────
export const statsApi = {
  get: () => apiFetch("/stats/"),
  getEntitlements: () => apiFetch("/stats/entitlements"),
  // only the student's OWN school (empty list if he has no school)
  getLeaderboard: () => apiFetch("/stats/leaderboard"),
};

// ─── Quiz APIs ────────────────────────────────────────────
export type QuizStartFilters = {
  subject?: string | null; // subject code from the catalog, e.g. "HISTORY"
  grade?: string | null; // class code, e.g. "G7"
  chapter?: string | null; // chapter code, e.g. "RIVERS"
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

// ─── Exam APIs (published exams of the student's school) ──
// If your exam screens already call these endpoints from another file, point them here so the 401 handling
// and the error texts are the same everywhere. saveAnswers / submit pass the body through as it is.
export const examApi = {
  available: () => apiFetch("/quiz/exam/available", {}, SLOW_TIMEOUT_MS),

  start: (assessment_id: string) =>
    apiFetch(
      "/quiz/exam/start",
      { method: "POST", body: JSON.stringify({ assessment_id }) },
      SLOW_TIMEOUT_MS
    ),

  attempt: (attempt_id: string) => apiFetch(`/quiz/exam/attempts/${encodeURIComponent(attempt_id)}`),

  saveAnswers: (attempt_id: string, body: any) =>
    apiFetch(`/quiz/exam/attempts/${encodeURIComponent(attempt_id)}/answers`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),

  submit: (attempt_id: string, body: any = {}) =>
    apiFetch(`/quiz/exam/attempts/${encodeURIComponent(attempt_id)}/submit`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // 403 with a readable `detail` while the review is not open yet: show that text, do not crash
  review: (attempt_id: string) => apiFetch(`/quiz/exam/attempts/${encodeURIComponent(attempt_id)}/review`),

  history: () => apiFetch("/quiz/exam/history"),
};

// ─── GK APIs ─────────────────────────────────────────────
export const gkApi = {
  // Fetches today's questions (the student's school set, or the public school's set when he has no school)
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

// ─── Billing APIs ───────────────────────────────────────────
export const billingApi = {
  getPlans: () => apiFetch("/billing/plans"),

  // Student in-app payment (Razorpay order, not an autopay subscription - see easyquizzy-backend's
  // student_billing.py). Requires auth.
  createOrder: (planCode: string) =>
    apiFetch("/billing/razorpay/order", { method: "POST", body: JSON.stringify({ plan_code: planCode }) }),

  verifyPayment: (razorpayOrderId: string, razorpayPaymentId: string, razorpaySignature: string) =>
    apiFetch("/billing/razorpay/verify", {
      method: "POST",
      body: JSON.stringify({
        razorpay_order_id: razorpayOrderId,
        razorpay_payment_id: razorpayPaymentId,
        razorpay_signature: razorpaySignature,
      }),
    }),
};