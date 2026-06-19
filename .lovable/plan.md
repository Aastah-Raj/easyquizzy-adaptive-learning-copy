## Goal

Create realistic sample data for **10 Indian exams**, **30 topics**, and a **1000-user** workload, then validate the end-to-end workflow (question selection → attempt → scoring → analytics → recommendations).

## Constraint that shapes the plan

`profiles`, `exam_attempts`, `responses`, `user_stats`, `user_skill_profile` all FK to `auth.users` with cascade. The Lovable Cloud rules forbid touching the `auth` schema, so I **cannot insert 1000 fake auth users**. Real users only land in those tables when they actually sign up.

So the plan splits into two layers:

1. **Real schema seed** — only what doesn't need a user: the question bank, affiliate products, ads settings, billing plans.
2. **Simulation layer** — a new `sim_users` / `sim_attempts` / `sim_responses` set of tables (no `auth.users` FK) that mirrors the real workflow numerically so we can validate selection, scoring, cohorting, and recommendations against 1,000 synthetic learners.

## What gets created

### 1. Exams & topics catalogue (10 × 30)

10 Indian exams:

```text
SSC-CGL, UPSC-CSE, IBPS-PO, SBI-PO, CAT, NEET, JEE-MAIN,
RRB-NTPC, GATE-CS, CTET
```

30 topics spread across 6 buckets (5 each):

```text
Math:       Arithmetic, Algebra, Geometry, Mensuration, DI
English:    Grammar, Vocabulary, RC, Cloze, Para-Jumbles
GK:         Indian History, Geography, Polity, Economy, Current Affairs
Reasoning:  Verbal, Non-Verbal, Logical, Analytical, Puzzles
Science:    Physics, Chemistry, Biology, Environment, Tech
CS:         DSA, OS, DBMS, Networks, Programming
```

Each (exam, topic) pair is mapped through a weighted matrix so SSC-CGL leans Math/English/GK/Reasoning, GATE-CS leans CS, NEET leans Science, etc.

### 2. Question bank seed (~3,000 rows)

For each `(exam, topic)` pair allowed by the matrix, generate 5 questions across difficulty 1–5. Realistic stems (e.g., "What is 15% of 240?", "Identify the synonym of 'ubiquitous'", "Who wrote the Indian Constitution's preamble?") with 4 options, `correct_index`, IRT params (`irt_a=0.8–1.4`, `irt_b = difficulty-3`, `irt_c=0.22`), `approved=true`, `source='seed'`.

Generated via a single SQL migration using `generate_series` + a curated CTE of stems per topic.

### 3. Affiliate / book / ad catalogue

~15 rows in `affiliate_products` covering exam-targeted books ("Lucent GK", "RS Aggarwal Quant", "Wren & Martin", "Cormen DSA", etc.) with `target_tiers`, `target_topics`, `min_accuracy`/`max_accuracy` bands so the existing `recommend_for_user` RPC has variety to choose from.

### 4. Ads settings & billing plans

Confirm `ads_settings` rows exist for free/premium/pro. Add 3 `billing_plans` rows if missing (Free, Premium ₹299/mo, Pro ₹999/mo).

### 5. Simulation layer (new, isolated)

Three new tables, **no auth.users FK** so they're populated entirely from SQL:

- `sim_users` (1,000 rows): `id`, `display_name`, `tier`, `target_exam`, `skill_theta` (–2..+2), `created_at`
- `sim_attempts`: per user, 5–15 attempts across random (exam, topic), with `score`, `accuracy`, `theta` computed from skill vs. question difficulty using the 3PL formula
- `sim_responses`: per attempt, one row per question with `is_correct` sampled from `p3pl(theta, a, b, c)`

These tables get the same RLS treatment (admin-only) and grants. They live alongside the real tables so the app continues to work normally for actual signed-in users.

### 6. Analytics views over the simulation

A handful of read-only views:

- `sim_kpi_overview` — totals, avg accuracy, tier mix
- `sim_kpi_exam_topics` — attempts & accuracy per (exam, topic)
- `sim_kpi_cohorts` — bucketed by accuracy band (struggling / improving / high_performer) using the same thresholds as `label_user_cohorts`

### 7. Validation report

After the migration runs, I'll execute a series of `psql` checks and print a single report:

```text
Exams seeded:            10
Topics seeded:           30
Question bank rows:      ~3,000   (approved=true)
Coverage gaps:           0 (every allowed exam×topic has ≥5 Qs)
Affiliate products:      15
Sim users:               1,000
Sim attempts:            ~10,000
Sim responses:           ~100,000
Avg accuracy by tier:    free X.XX  premium Y.YY  pro Z.ZZ
Cohort distribution:     {struggling: …, improving: …, high_performer: …}
Recommendations smoke:   recommend_for_user(<sample sim user>) → top 5 items
start-exam dry-run:      bandit picks across 5 difficulty bands for SSC-CGL/Math
```

If any check fails (e.g., a topic has zero questions, or recommendations return nothing), I patch the seed and re-run before reporting back.

## Out of scope / honest limits

- **No real 1,000 auth users.** Anything tied to `auth.users` (real `profiles`, `user_stats`, leaderboard, real `exam_attempts`) stays empty for synthetic users — the simulation is the substitute. You can sign in yourself to walk the live UI flow against the seeded bank.
- **AI generation is not exercised** here — questions are curated seeds, not LLM-generated. The LLM path (admin → generate-questions) remains available and untouched.
- **Payments** aren't exercised; tier is just stamped on `sim_users`.

## Technical plan (execution order)

1. Migration A — `question_bank` seed (3k rows), `affiliate_products` seed, `ads_settings` + `billing_plans` upsert.
2. Migration B — `sim_users`, `sim_attempts`, `sim_responses` tables + grants + admin RLS + the 3 analytics views.
3. Data insert (via insert tool, not migration) — generate 1,000 sim users, ~10k attempts, ~100k responses using `generate_series` and the 3PL model.
4. Run validation queries with `psql` and produce the report above.

Approve and I'll execute steps 1–4 in order.
