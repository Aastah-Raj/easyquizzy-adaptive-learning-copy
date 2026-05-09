# EasyQuizzy — Phased Build Plan

A mobile-first, AI-powered adaptive quiz PWA built on **React + Vite + Lovable Cloud (Postgres/Auth/Storage/Edge Functions) + Lovable AI Gateway (Gemini/GPT)**.

Native iOS/Android, Firebase/GCP/Cloud Run, and RevenueCat are out of scope for Lovable — we'll use equivalent web-native services. The data model and edge functions will be designed cleanly so a future React Native client can reuse the same backend.

---

## Guiding principles (apply to every phase)

- **Do once, use forever**: AI generations are written to a shared `ai_cache` / `generated_questions` table, keyed by a content hash, and reused globally.
- **No LLM during live quiz**: Adaptive selection is deterministic (rule-based + IRT-style) over a pre-generated pool.
- **Batch I/O**: One fetch per exam start; one batch write on submit.
- **Mobile-first UI**: Designed at 375–430px first, scales up. Installable via simple manifest (no service worker by default — avoids Lovable preview issues).
- **Semantic design tokens** in `index.css` + `tailwind.config.ts`; gamified vs. standard UI driven by a theme switch.

---

## Phase 1 — Foundation & Auth (build now)

**Goal:** Working installable web app, branded shell, auth, profile, role system.

- Enable Lovable Cloud.
- Design system: dark/light tokens, primary/accent palette, gamified vs. standard theme variants, mobile-first layout shell (bottom tab nav: Home, Practice, GK, Multiplayer, Profile).
- Auth: email/password + Google sign-in, guest mode (anonymous Supabase session).
- Tables: `profiles`, `user_roles` (separate table + `has_role` SECURITY DEFINER fn), `app_role` enum (`user`, `premium`, `pro`, `admin`, `institution_admin`).
- Pages: Landing, Sign in/up, Onboarding (exam interest, target exams, skill self-assessment), Profile, Settings (theme, notifications).
- Installable web manifest + icons (no service worker).

## Phase 2 — Question Bank & Adaptive Exam Engine

**Goal:** Take a real adaptive exam end-to-end with deterministic logic.

- Tables: `question_bank` (topic, subtopic, exam_type, difficulty 1–5, skill, bloom_level, irt_a/b/c params, source), `exams`, `exam_attempts`, `responses`, `user_skill_profile`.
- Seed script: import a curated starter bank per exam category.
- Edge function `start-exam`: returns 30–50 questions in one payload using rule-based adaptive selection from cached pool.
- Client: timed exam runner (30 min), per-question timer, offline-resume via IndexedDB, batch submit.
- Edge function `submit-exam`: deterministic MCQ scoring, percentile calc, topic mastery delta, single batched write.
- Results screen: score, topic strengths/weaknesses, recommended next topics.

## Phase 3 — AI Question Generation Pipeline (offline, cached)

**Goal:** Grow the question bank automatically and cheaply.

- Edge function `generate-questions` (admin-triggered + scheduled via pg_cron): batches Gemini calls to produce MCQs + distractors + explanations + metadata, writes to `generated_questions` with content hash for dedup.
- `ai_cache` table for prompt → response reuse.
- Admin moderation UI: approve / reject / edit before promotion to `question_bank`.
- AI explanations gated behind premium entitlement at read time, but generated once and cached.

## Phase 4 — Daily GK / Current Affairs Pipeline

**Goal:** Fresh daily quizzes with near-zero per-user cost.

- Tables: `gk_articles`, `gk_questions`, `daily_gk_sets`.
- Scheduled edge function (pg_cron, 2–4×/day): fetch RSS feeds → dedupe → cluster → batch-summarize with Gemini → generate MCQs → tag (National, Intl, Economy, S&T, Sports, Awards, Env, Govt Schemes).
- Daily GK quiz screen + "today's brief" card on home.

## Phase 5 — Gamification, Streaks & Sharing

- Tables: `streaks`, `badges`, `user_badges`, `achievements`, `leaderboards` (materialized view, refreshed hourly).
- Daily streak engine, badge unlocks, XP, levels.
- Shareable rank cards (canvas-rendered PNG) with WhatsApp / native share-sheet integration via Web Share API.
- Referral codes + attribution table.

## Phase 6 — Real-Time Multiplayer

- Use **Supabase Realtime** (Postgres changes + presence channels) instead of Firebase RTDB.
- Tables: `matches`, `match_players`, `match_events`.
- Edge function `matchmake`: queue + 3-second timeout → bot fallback (deterministic bot using skill profile).
- Live match UI: presence dots, synced timer, live scoreboard, post-match results.
- Tournament mode (bracket table) in a sub-phase.

## Phase 7 — Conversational AI Analytics Dashboard

- Separate `/admin` route group, gated by `admin` role.
- ChatGPT-style UI with suggested queries (Retention, Churn risk, Revenue forecast, Cohort breakdown).
- Edge function `ai-insights`: Gemini with **tool calling** to safe, parameterized SQL views (no raw SQL from model). Returns structured insight + chart spec; client renders with Recharts.
- KPI tiles: DAU/MAU, retention curves, conversion funnel, exam completion rate.

## Phase 8 — Monetization

- **Stripe** via Lovable's built-in payments (replaces RevenueCat, which is mobile-only). Tiers: Free, Premium (monthly/annual), Pro/Elite, Institutional.
- Exam-specific passes (UPSC, SSC, Banking, CAT, GRE/GMAT, JEE, NEET, Coding, Company aptitude) as one-time purchases.
- Microtransactions: AI explanation credits, mock test packs, streak protection, tournament passes.
- `entitlements` table synced from Stripe webhook → drives gating across app.
- Promo codes, free trials, grace period via Stripe native features.

## Phase 9 — Intelligence Layer (RL / Bandits)

- `experiments`, `experiment_assignments`, `experiment_outcomes` tables.
- Server-side epsilon-greedy + multi-armed bandit module (TypeScript, runs in edge function on cron) optimizing: difficulty curve, quiz length, notification timing, paywall offer variant.
- Cohort labeler (nightly job): High Performer, Consistent Learner, Improving, Struggling, At-Risk, Premium Candidate.

## Phase 10 — B2B / B2G / White-label

- `organizations`, `org_members`, `org_seats`, `private_question_banks` tables.
- Org admin dashboard: bulk CSV onboarding, seat management, branded subdomain config, private content, progress reporting, CSV/PDF exports.
- SSO via Supabase SAML (enterprise add-on).
- Recruitment module: candidate assessments, ranking, exportable reports, basic webcam-snapshot proctoring.
- Certificates & badges: signed PDF certificates stored in Storage, public verification URL.

## Phase 11 — Ads & Affiliates (optional)

- AdSense slots for free-tier users (banner + interstitial between exams).
- Affiliate links table + click tracking edge function.

## Phase 12 — Hardening & Launch

- RLS policies audited per table; security memory updated.
- Structured logging in every edge function, retry + idempotency keys for cron jobs.
- Rate limits per user via Postgres function.
- Lighthouse pass (perf, a11y, SEO), meta tags, JSON-LD, sitemap.
- Cost dashboard page (admin) showing AI tokens, DB rows, storage.

---

## Technical details (for reference)

### Stack mapping (spec → Lovable equivalent)
| Spec | Built as |
|---|---|
| Expo React Native | React + Vite PWA (mobile-first), installable via manifest |
| Firebase Auth | Supabase Auth (email + Google) |
| Firestore | Postgres (Lovable Cloud) |
| Realtime DB | Supabase Realtime |
| Cloud Run | Supabase Edge Functions (Deno) |
| Cloud Scheduler | pg_cron |
| Cloud Tasks / Pub/Sub | pg_cron + Postgres queue table |
| Secret Manager | Lovable Cloud secrets |
| RevenueCat | Stripe (Lovable built-in payments) |
| Gemini direct | Lovable AI Gateway (Gemini 2.5/3, GPT-5) |
| AdMob | Google AdSense (web) |

### Core data model (high level)
```text
auth.users ──┬── profiles
             ├── user_roles ── app_role
             ├── user_skill_profile
             ├── exam_attempts ── responses
             ├── streaks / user_badges
             ├── entitlements ── stripe events
             └── org_members ── organizations ── org_seats

question_bank ◄── generated_questions ◄── ai_cache
gk_articles ── gk_questions ── daily_gk_sets
matches ── match_players ── match_events
experiments ── assignments ── outcomes
```

### Cost-control rules baked into the build
1. Adaptive engine = pure SQL/TS; never calls LLM mid-exam.
2. All AI outputs hashed and cached in `ai_cache`; lookup before any Gemini call.
3. Exam start = 1 RPC returning full payload; submit = 1 batched insert.
4. GK summarization batched (10–20 articles per Gemini call).
5. Default model `google/gemini-3-flash-preview`; escalate to Pro only for admin/premium evaluations.
6. Leaderboards via materialized views, not live aggregation.

### What I'll deliver in Phase 1 if you approve
- Lovable Cloud enabled
- Design system + mobile shell with bottom tab nav
- Auth (email + Google) + guest mode
- `profiles`, `user_roles`, `has_role()` with RLS
- Onboarding flow + Profile/Settings screens
- Installable web manifest

After Phase 1 ships, say "next phase" (or pick a specific one) and I'll build it.

---

## Confirm to proceed

Reply **"start phase 1"** to begin, or tell me to reorder/merge phases.