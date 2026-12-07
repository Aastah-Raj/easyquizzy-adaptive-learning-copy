import { useEffect, useState } from "react";
import {
  authApi,
  getToken,
  getUser,
  isSessionRejected,
  onUnauthorized,
  removeToken,
  saveSession,
  setUser,
} from "../lib/api";

export interface User {
  id: string;
  email: string;
  display_name: string | null;
  // The answer of signup / signin / verify-email / Google has NO roles, target_exams, ui_mode or avatar_url.
  // /auth/me (a moment later, in the background) fills them in.
  roles?: string[];
  onboarded: boolean;
  target_exams?: string[];
  ui_mode?: string;
  avatar_url?: string | null;
  // SCHOOLS: undefined = not known yet (a user saved on the phone before schools existed: /auth/me fills it in),
  // null = the student has NO school yet, a string = the school's id.
  school_id?: string | null;
  school_name?: string | null;
}

// Where the app should be right now. ONE place decides it (see nextRoute) so no screen repeats this logic.
//   "wait"        - still reading the phone / asking the server: show a spinner, do not navigate
//   "unreachable" - there is a login token but the server did not answer and no user is saved: show "Can't reach the server"
//   others        - a screen to open
// (The "enter the email code" step happens BEFORE any session exists, inside /auth, so it counts as "/auth".)
// "/school" and "/onboarding" are kept in the type so old code still compiles, but nextRoute() does not return them any more.
export type NextRoute = "wait" | "unreachable" | "/auth" | "/school" | "/onboarding" | "/(tabs)";

interface AuthState {
  user: User | null;
  roles: string[];
  isAdmin: boolean;
  loading: boolean;
  serverWaking: boolean; // the server did not answer (asleep / no network); we keep trying, the person stays logged in
  serverUnreachable: boolean; // token on the phone, no saved user, all retries failed: NOT a logout, show a retry screen
  needsSchool: boolean; // signed in, but has no school (yet). NOT a block any more: only the school-based screens use it
  route: NextRoute; // nextRoute() of the values above
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

export function nextRoute(s: {
  user: User | null;
  loading: boolean;
  serverUnreachable: boolean;
}): NextRoute {
  if (s.loading) return "wait";
  if (!s.user) return s.serverUnreachable ? "unreachable" : "/auth"; // (a) not signed in, (b) token but no server
  // A school is OPTIONAL now (it can be added or changed later from Profile) and the onboarding step (exams, look) is gone:
  // everybody who is signed in goes straight to the tabs.
  return "/(tabs)";
}

// ─────────────────────────────────────────────────────────────────────────────
// What changed in this version (everything else is as before):
//   1. setSession(res): login / verify-email / Google screens call it instead of saveSession + refreshUser. It saves the
//      token AND shows the new user to the whole app at once; /auth/me then runs in the background (roles etc.).
//   2. serverUnreachable: a token but no saved user and every retry failed -> NOT "logged out" any more, a retry screen.
//   3. nextRoute(): the one place that decides login / retry / home.
//   4. signOut / a 401 clear everything of the old person (listeners added with onSignOut, the pending retry, the
//      request in flight), so the next person never sees old data.
//   5. A 401 from ANY normal api call (quiz, GK, battle, exams, ...) makes a forced /auth/me check right away (onUnauthorized).
//   6. User type: roles optional, is_guest removed (the backend does not send it any more).
//   7. NEW: no onboarding step and no forced school step. Every user is shown as onboarded (see setSnap).
// Kept: logout ONLY on 401, one shared session, retry plan, patchUser.
// ─────────────────────────────────────────────────────────────────────────────

type Snapshot = { user: User | null; loading: boolean; serverWaking: boolean; serverUnreachable: boolean };

let snap: Snapshot = { user: null, loading: true, serverWaking: false, serverUnreachable: false };
const listeners = new Set<(s: Snapshot) => void>();

function setSnap(patch: Partial<Snapshot>) {
  // The onboarding step does not exist any more, so every user counts as onboarded. This way no screen (Home, tabs, ...)
  // that still looks at user.onboarded can send the student to an onboarding page again.
  if (patch.user) patch = { ...patch, user: { ...patch.user, onboarded: true } };
  snap = { ...snap, ...patch };
  listeners.forEach((l) => l(snap));
}

const FRESH_MS = 20_000; // a /auth/me answer this recent is reused, no new request
// While the server is not answering: try again after these waits (about as long as a Render cold start)
const RETRY_DELAYS_MS = [4_000, 8_000, 15_000, 30_000, 30_000, 30_000, 30_000];

let inflight: Promise<void> | null = null;
let verifiedToken: string | null = null;
let verifiedAt = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryCount = 0;

function clearRetry() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  retryCount = 0;
}

function scheduleRetry() {
  if (retryTimer) return;
  if (retryCount >= RETRY_DELAYS_MS.length) {
    // gave up for now: the token is kept. With a saved user the person keeps using the app;
    // without one he sees the "Can't reach the server" screen (NOT the login page).
    retryCount = 0;
    setSnap({ serverWaking: false, loading: false, serverUnreachable: !snap.user });
    return;
  }
  const delay = RETRY_DELAYS_MS[retryCount++];
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void verify(true);
  }, delay);
}

// ─── Clean-up when a person leaves (sign-out or a rejected token) ──
// Other parts of the app register what must be cleared, for example:
//   onSignOut(() => queryClient.clear());          // react-query cache
//   onSignOut(() => stopBattlePolling());          // battle polling timer
// register inside a useEffect and return the function it gives back, or call it once at module level.
const signOutCleanups = new Set<() => void | Promise<void>>();
export function onSignOut(cb: () => void | Promise<void>): () => void {
  signOutCleanups.add(cb);
  return () => {
    signOutCleanups.delete(cb);
  };
}

async function endSession(clearInflight: boolean) {
  clearRetry();
  verifiedToken = null;
  verifiedAt = 0;
  if (clearInflight) inflight = null;
  await removeToken();
  setSnap({ user: null, loading: false, serverWaking: false, serverUnreachable: false });
  for (const cb of Array.from(signOutCleanups)) {
    try {
      await cb();
    } catch {
      /* a clean-up must never stop the sign-out */
    }
  }
}

// Reads what is on the phone (token + cached user). No network, so it is fast.
async function syncLocal() {
  const token = await getToken();
  if (!token) {
    clearRetry();
    verifiedToken = null;
    setSnap({ user: null, loading: false, serverWaking: false, serverUnreachable: false });
    return;
  }
  const cached = await getUser();
  // keep the user the app already shows when it is the same person (it can be fresher than the phone copy)
  const shown = snap.user && (!cached || snap.user.id === cached.id) ? snap.user : cached;
  if (shown) setSnap({ user: shown as User, loading: false, serverUnreachable: false });
  else setSnap({ user: null, loading: true, serverUnreachable: false }); // nothing to show yet: wait for the server
}

// Asks the server who this token belongs to. Only ONE request at a time for the whole app.
async function verify(force: boolean): Promise<void> {
  if (inflight) {
    if (!force) return inflight;
    await inflight.catch(() => undefined); // a forced refresh must not reuse an answer that started earlier
    if (inflight) return inflight;
  }
  inflight = (async () => {
    try {
      const token = await getToken();
      if (!token) {
        clearRetry();
        verifiedToken = null;
        setSnap({ user: null, loading: false, serverWaking: false, serverUnreachable: false });
        return;
      }
      if (!force && token === verifiedToken && Date.now() - verifiedAt < FRESH_MS) {
        if (snap.loading) setSnap({ loading: false });
        return;
      }
      try {
        const data = await authApi.me();
        if ((await getToken()) !== token) return; // signed out or signed in as someone else meanwhile
        await setUser(data);
        verifiedToken = token;
        verifiedAt = Date.now();
        clearRetry();
        setSnap({ user: data as User, loading: false, serverWaking: false, serverUnreachable: false });
      } catch (e) {
        if ((await getToken()) !== token) return;
        if (isSessionRejected(e)) {
          // the server clearly said no (401): the token really is bad
          await endSession(false);
          return;
        }
        // no network / timeout / 429 / 5xx / any other answer: do NOT log out. Keep the cached user and try again soon.
        setSnap({ serverWaking: true });
        scheduleRetry();
      }
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

// Any normal api call got a 401: check at once with /auth/me. If that says 401 too, the person is logged out.
// (If the token changed meanwhile, for example a new login, the check uses the NEW token and nothing happens.)
let lastUnauthorizedAt = 0;
onUnauthorized(() => {
  const now = Date.now();
  if (now - lastUnauthorizedAt < 3_000) return; // many calls can fail at the same moment: one check is enough
  lastUnauthorizedAt = now;
  void verify(true);
});

// Updates the shared user right away (on the phone and for every screen). Use it after something the person just
// did, for example  patchUser({ school_id, school_name })  after PATCH /profile/school succeeded.
export async function patchUser(patch: Partial<User>): Promise<void> {
  const base = snap.user ?? ((await getUser()) as User | null);
  if (!base) return;
  const next = { ...base, ...patch } as User;
  await setUser(next);
  setSnap({ user: next, loading: false });
}

// Call this with the answer of signin / verify-email / Google. Returns false (and saves NOTHING) when the answer has no
// token, for example { verification_required: true }. On true the whole app already knows the user: no waiting for /auth/me.
export async function setSession(res: any): Promise<boolean> {
  if (!(await saveSession(res))) return false;
  clearRetry();
  verifiedToken = res.access_token;
  verifiedAt = Date.now();
  setSnap({
    user: (res.user ?? null) as User | null,
    loading: false,
    serverWaking: false,
    serverUnreachable: false,
  });
  void verify(true); // in the background: fills in roles, target_exams, school_name ...
  return true;
}

export function useAuth(): AuthState {
  const [state, setState] = useState<Snapshot>(snap);
  // false until this screen has read the phone's token / cached user (a few ms), so a screen that
  // opens right after sign-in never sees an old "logged out" answer and bounces back to the login page
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    listeners.add(setState);
    setState(snap); // something may have changed between the first render and now
    (async () => {
      await syncLocal();
      if (alive) setReady(true);
      void verify(false); // in the background: the cached user is already shown
    })();
    return () => {
      alive = false;
      listeners.delete(setState);
    };
  }, []);

  // Also used by the "Try again" button of the "Can't reach the server" screen.
  const refreshUser = async () => {
    if (!snap.user) {
      clearRetry();
      setSnap({ loading: true, serverWaking: false, serverUnreachable: false });
    }
    await verify(true);
  };

  const signOut = async () => {
    await endSession(true);
  };

  const user = state.user;
  const roles = user?.roles ?? [];
  const isAdmin = roles.includes("admin");
  const loading = !ready || state.loading;
  const needsSchool = !!user && user.school_id === null;

  return {
    user,
    roles,
    isAdmin,
    loading,
    serverWaking: state.serverWaking,
    serverUnreachable: state.serverUnreachable,
    needsSchool,
    route: nextRoute({ user, loading, serverUnreachable: state.serverUnreachable }),
    signOut,
    refreshUser,
  };
}