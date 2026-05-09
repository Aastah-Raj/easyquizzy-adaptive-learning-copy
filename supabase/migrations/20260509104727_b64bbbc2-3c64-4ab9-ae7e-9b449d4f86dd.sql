
-- Plans catalog (admin-editable)
create table if not exists public.billing_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,           -- e.g. 'premium_monthly', 'pass_upsc'
  name text not null,                  -- display name
  description text,
  kind text not null check (kind in ('subscription','one_time','credits')),
  -- pricing in paise (INR smallest unit). Tax-inclusive.
  amount_paise integer not null check (amount_paise >= 0),
  currency text not null default 'INR',
  gst_rate numeric not null default 18.0,   -- informational; price is tax-inclusive
  -- subscription only
  interval text check (interval in ('monthly','yearly','weekly','daily')),
  interval_count integer default 1,
  razorpay_plan_id text,               -- set after sync to Razorpay
  -- entitlements unlocked when active
  entitlements jsonb not null default '{}'::jsonb,  -- e.g. { "tier": "premium", "exam_pass": "upsc", "ai_credits": 100 }
  features jsonb not null default '[]'::jsonb,      -- bullet list for pricing page
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger billing_plans_updated_at
before update on public.billing_plans
for each row execute function public.tg_set_updated_at();

alter table public.billing_plans enable row level security;

create policy "plans read all active" on public.billing_plans
for select to authenticated using (active = true or has_role(auth.uid(),'admin'));

create policy "plans admin all" on public.billing_plans
for all to authenticated
using (has_role(auth.uid(),'admin'))
with check (has_role(auth.uid(),'admin'));

-- Subscriptions (Razorpay-backed)
create table if not exists public.user_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  plan_id uuid not null references public.billing_plans(id) on delete restrict,
  razorpay_subscription_id text unique,
  status text not null default 'created',  -- created, authenticated, active, paused, halted, cancelled, completed, expired
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger user_subscriptions_updated_at
before update on public.user_subscriptions
for each row execute function public.tg_set_updated_at();

create index if not exists idx_user_subs_user on public.user_subscriptions(user_id);

alter table public.user_subscriptions enable row level security;

create policy "subs select own or admin" on public.user_subscriptions
for select to authenticated
using (auth.uid() = user_id or has_role(auth.uid(),'admin'));

-- writes only via service role / edge functions (no insert/update policies for users)

-- Payments / orders log
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  plan_id uuid references public.billing_plans(id) on delete set null,
  kind text not null,  -- 'one_time','subscription','credits'
  razorpay_order_id text,
  razorpay_payment_id text unique,
  razorpay_subscription_id text,
  amount_paise integer not null,
  currency text not null default 'INR',
  status text not null default 'created',  -- created, authorized, captured, failed, refunded
  method text,                              -- card, upi, netbanking, wallet, emi
  notes jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger payments_updated_at
before update on public.payments
for each row execute function public.tg_set_updated_at();

create index if not exists idx_payments_user on public.payments(user_id);

alter table public.payments enable row level security;

create policy "payments select own or admin" on public.payments
for select to authenticated
using (auth.uid() = user_id or has_role(auth.uid(),'admin'));

-- Entitlements: computed access flags per user
create table if not exists public.user_entitlements (
  user_id uuid primary key,
  tier text not null default 'free',           -- free | premium | pro | elite
  exam_passes text[] not null default '{}',    -- ['upsc','ssc',...]
  ai_credits integer not null default 0,
  streak_freezes integer not null default 0,
  premium_until timestamptz,                   -- subscription end if active
  updated_at timestamptz not null default now()
);

create trigger user_entitlements_updated_at
before update on public.user_entitlements
for each row execute function public.tg_set_updated_at();

alter table public.user_entitlements enable row level security;

create policy "ent select own or admin" on public.user_entitlements
for select to authenticated
using (auth.uid() = user_id or has_role(auth.uid(),'admin'));

-- Razorpay webhook event log (idempotency)
create table if not exists public.razorpay_events (
  id uuid primary key default gen_random_uuid(),
  event_id text not null unique,
  event_type text not null,
  payload jsonb not null,
  processed_at timestamptz not null default now()
);

alter table public.razorpay_events enable row level security;

create policy "rzp_events admin read" on public.razorpay_events
for select to authenticated using (has_role(auth.uid(),'admin'));

-- Helper: apply entitlements from a plan to a user (additive)
create or replace function public.apply_plan_entitlements(_user_id uuid, _plan_id uuid, _period_end timestamptz default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  e jsonb;
  add_credits int;
  add_freezes int;
  pass text;
  tier_val text;
begin
  insert into public.user_entitlements(user_id) values (_user_id) on conflict (user_id) do nothing;
  select entitlements into e from public.billing_plans where id = _plan_id;
  if e is null then return; end if;

  tier_val := e->>'tier';
  add_credits := coalesce((e->>'ai_credits')::int, 0);
  add_freezes := coalesce((e->>'streak_freezes')::int, 0);
  pass := e->>'exam_pass';

  update public.user_entitlements
    set tier = case when tier_val is not null then tier_val else tier end,
        ai_credits = ai_credits + add_credits,
        streak_freezes = streak_freezes + add_freezes,
        exam_passes = case when pass is not null and not (pass = any(exam_passes))
                           then array_append(exam_passes, pass) else exam_passes end,
        premium_until = case when _period_end is not null then _period_end else premium_until end,
        updated_at = now()
    where user_id = _user_id;
end $$;

revoke execute on function public.apply_plan_entitlements(uuid, uuid, timestamptz) from public, anon, authenticated;
