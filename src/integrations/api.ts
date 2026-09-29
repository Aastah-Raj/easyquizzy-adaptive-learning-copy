// // Central API client — replaces Supabase calls
// // All requests go to our FastAPI backend at localhost:8000

// const BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:8000";

// // ─── Token Management ─────────────────────────────────────
// export function getToken(): string | null {
//   return localStorage.getItem("access_token");
// }

// export function setToken(token: string) {
//   localStorage.setItem("access_token", token);
// }

// export function removeToken() {
//   localStorage.removeItem("access_token");
//   localStorage.removeItem("current_user");
// }

// export function getUser() {
//   const raw = localStorage.getItem("current_user");
//   return raw ? JSON.parse(raw) : null;
// }

// export function setUser(user: any) {
//   localStorage.setItem("current_user", JSON.stringify(user));
// }

// // ─── Base Fetch ───────────────────────────────────────────
// async function apiFetch(path: string, options: RequestInit = {}) {
//   const token = getToken();
//   const headers: Record<string, string> = {
//     "Content-Type": "application/json",
//     ...(options.headers as Record<string, string>),
//   };
//   if (token) headers["Authorization"] = `Bearer ${token}`;

//   const res = await fetch(`${BASE_URL}${path}`, { ...options, headers });
//   const data = await res.json();

//   if (!res.ok) {
//     throw new Error(data.detail || "Request failed");
//   }
//   return data;
// }

// // ─── Auth APIs ────────────────────────────────────────────
// export const authApi = {
//   signup: (email: string, password: string, display_name: string) =>
//     apiFetch("/auth/signup", {
//       method: "POST",
//       body: JSON.stringify({ email, password, display_name }),
//     }),

//   signin: (email: string, password: string) =>
//     apiFetch("/auth/signin", {
//       method: "POST",
//       body: JSON.stringify({ email, password }),
//     }),

//   guest: () =>
//     apiFetch("/auth/guest", { method: "POST" }),

//   googleUrl: () =>
//     apiFetch("/auth/google/url"),

//   googleCallback: (code: string) =>
//     apiFetch("/auth/google/callback", {
//       method: "POST",
//       body: JSON.stringify({ code }),
//     }),

//   me: () =>
//     apiFetch("/auth/me?token=" + getToken()),

//   signout: () => {
//     removeToken();
//     return apiFetch("/auth/signout", { method: "POST" });
//   },
// };

// // ─── Profile APIs ─────────────────────────────────────────
// export const profileApi = {
//   get: () => apiFetch("/profile/"),

//   onboard: (target_exams: string[], ui_mode: string) =>
//     apiFetch("/profile/onboard", {
//       method: "PATCH",
//       body: JSON.stringify({ target_exams, ui_mode }),
//     }),

//   update: (display_name?: string, ui_mode?: string) =>
//     apiFetch("/profile/", {
//       method: "PATCH",
//       body: JSON.stringify({ display_name, ui_mode }),
//     }),

//   getBadges: () => apiFetch("/profile/badges"),
// };

// // ─── Stats APIs ───────────────────────────────────────────
// export const statsApi = {
//   get: () => apiFetch("/stats/"),
//   getEntitlements: () => apiFetch("/stats/entitlements"),
//   getLeaderboard: () => apiFetch("/stats/leaderboard"),
// };

// // ─── Quiz APIs ────────────────────────────────────────────
// export const quizApi = {
//   start: (exam_type: string, topic: string | null, num_questions: number, duration_seconds: number) =>
//     apiFetch("/quiz/start", {
//       method: "POST",
//       body: JSON.stringify({ exam_type, topic, num_questions, duration_seconds }),
//     }),

//   submit: (attempt_id: string, answers: any[]) =>
//     apiFetch("/quiz/submit", {
//       method: "POST",
//       body: JSON.stringify({ attempt_id, answers }),
//     }),
// };

// // ─── GK APIs ─────────────────────────────────────────────
// export const gkApi = {
//   getToday: () => apiFetch("/gk/today"),

//   submit: (set_id: string, answers: { question_id: string; selected_index: number }[]) =>
//     apiFetch("/gk/submit", {
//       method: "POST",
//       body: JSON.stringify({ set_id, answers }),
//     }),
// };

// // ─── Battle APIs ──────────────────────────────────────────
// export const battleApi = {
//   join: (topic: string, difficulty: number, num_questions: number) =>
//     apiFetch("/battle/join", {
//       method: "POST",
//       body: JSON.stringify({ topic, difficulty, num_questions }),
//     }),

//   getRoom: (room_id: string) => apiFetch(`/battle/${room_id}`),

//   answer: (room_id: string, question_idx: number, selected_index: number, time_ms: number) =>
//     apiFetch("/battle/answer", {
//       method: "POST",
//       body: JSON.stringify({ room_id, question_idx, selected_index, time_ms }),
//     }),
// };

// // ─── Recommendations APIs ─────────────────────────────────
// export const recommendationsApi = {
//   get: (kind?: string, limit = 3) =>
//     apiFetch(`/recommendations/?${kind ? `kind=${kind}&` : ""}limit=${limit}`),
// };

// // ─── Admin APIs ───────────────────────────────────────────
// export const adminApi = {
//   generateQuestions: (params: any) =>
//     apiFetch("/admin/generate-questions", { method: "POST", body: JSON.stringify(params) }),

//   getJobs: () => apiFetch("/admin/generation-jobs"),

//   generateGk: (count: number = 5) =>
//     apiFetch("/admin/generate-gk", { method: "POST", body: JSON.stringify({ count }) }),

//   getAdsSettings: () => apiFetch("/admin/ads-settings"),

//   updateAdsSettings: (tier: string, ads_enabled: boolean, affiliates_enabled: boolean) =>
//     apiFetch("/admin/ads-settings", {
//       method: "PUT",
//       body: JSON.stringify({ tier, ads_enabled, affiliates_enabled }),
//     }),

//   getBillingPlans: () => apiFetch("/admin/billing-plans"),
//   createBillingPlan: (plan: any) =>
//     apiFetch("/admin/billing-plans", { method: "POST", body: JSON.stringify(plan) }),
//   updateBillingPlan: (id: string, plan: any) =>
//     apiFetch(`/admin/billing-plans/${id}`, { method: "PUT", body: JSON.stringify(plan) }),
//   deleteBillingPlan: (id: string) =>
//     apiFetch(`/admin/billing-plans/${id}`, { method: "DELETE" }),

//   getAffiliateProducts: () => apiFetch("/admin/affiliate-products"),
//   createAffiliateProduct: (product: any) =>
//     apiFetch("/admin/affiliate-products", { method: "POST", body: JSON.stringify(product) }),
//   updateAffiliateProduct: (id: string, patch: any) =>
//     apiFetch(`/admin/affiliate-products/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
//   deleteAffiliateProduct: (id: string) =>
//     apiFetch(`/admin/affiliate-products/${id}`, { method: "DELETE" }),

//   getCohortMetrics: () => apiFetch("/admin/cohort-metrics"),
//   getKpi: () => apiFetch("/admin/kpi"),

//   getAiInsights: (messages: { role: string; content: string }[]) =>
//     apiFetch("/admin/ai-insights", { method: "POST", body: JSON.stringify({ messages }) }),
// };




// Central API client — replaces Supabase calls
// All requests go to our FastAPI backend at localhost:8000

// const BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:8090";
const BASE_URL = process.env.EXPO_PUBLIC_API_URL || "https://easyquizzy-backend.onrender.com";

// ─── Token Management ─────────────────────────────────────
export function getToken(): string | null {
  return localStorage.getItem("access_token");
}

export function setToken(token: string) {
  localStorage.setItem("access_token", token);
}

export function removeToken() {
  localStorage.removeItem("access_token");
  localStorage.removeItem("current_user");
}

export function getUser() {
  const raw = localStorage.getItem("current_user");
  return raw ? JSON.parse(raw) : null;
}

export function setUser(user: any) {
  localStorage.setItem("current_user", JSON.stringify(user));
}

// ─── Base Fetch ───────────────────────────────────────────
async function apiFetch(path: string, options: RequestInit = {}) {
  const token = getToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(`${BASE_URL}${path}`, { ...options, headers });
  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.detail || "Request failed");
  }
  return data;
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
export const quizApi = {
  start: (exam_type: string, topic: string | null, num_questions: number, duration_seconds: number) =>
    apiFetch("/quiz/start", {
      method: "POST",
      body: JSON.stringify({ exam_type, topic, num_questions, duration_seconds }),
    }),

  submit: (attempt_id: string, answers: any[]) =>
    apiFetch("/quiz/submit", {
      method: "POST",
      body: JSON.stringify({ attempt_id, answers }),
    }),
};

// ─── GK APIs ─────────────────────────────────────────────
export const gkApi = {
  getToday: () => apiFetch("/gk/today"),

  submit: (set_id: string, answers: { question_id: string; selected_index: number }[]) =>
    apiFetch("/gk/submit", {
      method: "POST",
      body: JSON.stringify({ set_id, answers }),
    }),
};

// ─── Battle APIs ──────────────────────────────────────────
export const battleApi = {
  join: (topic: string, difficulty: number, num_questions: number) =>
    apiFetch("/battle/join", {
      method: "POST",
      body: JSON.stringify({ topic, difficulty, num_questions }),
    }),

  getRoom: (room_id: string) => apiFetch(`/battle/${room_id}`),

  answer: (room_id: string, question_idx: number, selected_index: number, time_ms: number) =>
    apiFetch("/battle/answer", {
      method: "POST",
      body: JSON.stringify({ room_id, question_idx, selected_index, time_ms }),
    }),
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