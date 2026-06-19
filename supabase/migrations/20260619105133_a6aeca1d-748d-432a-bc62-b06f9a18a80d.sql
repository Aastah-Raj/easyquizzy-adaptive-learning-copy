
-- Cohort enum
do $$ begin
  create type public.cohort_label as enum (
    'high_performer','consistent_learner','improving','struggling','at_risk','premium_candidate','new_user','dormant'
  );
exception when duplicate_object then null; end $$;

create table if not exists public.user_cohorts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  label public.cohort_label not null,
  score numeric not null default 0,
  signals jsonb not null default '{}'::jsonb,
  labeled_at timestamptz not null default now()
);

grant select on public.user_cohorts to authenticated;
grant all on public.user_cohorts to service_role;

alter table public.user_cohorts enable row level security;

create policy "Users view own cohort" on public.user_cohorts
  for select to authenticated using (auth.uid() = user_id);

create policy "Admins view all cohorts" on public.user_cohorts
  for select to authenticated using (public.has_role(auth.uid(),'admin'));

create policy "Service role manages cohorts" on public.user_cohorts
  for all to service_role using (true) with check (true);

-- Labeler: recomputes cohort for every profile
create or replace function public.label_user_cohorts()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n int := 0;
  r record;
  v_label public.cohort_label;
  v_score numeric;
  v_signals jsonb;
  v_attempts int;
  v_acc numeric;
  v_streak int;
  v_xp int;
  v_last_active date;
  v_days_since int;
  v_tier text;
  v_account_age int;
begin
  for r in select id from public.profiles loop
    select coalesce(count(*),0),
           coalesce(round(avg(accuracy)::numeric,3),0)
      into v_attempts, v_acc
      from public.exam_attempts
      where user_id = r.id and status='submitted'
        and submitted_at >= now() - interval '30 days';

    select coalesce(current_streak,0), coalesce(xp,0), last_active_date
      into v_streak, v_xp, v_last_active
      from public.user_stats where user_id = r.id;

    select coalesce(tier,'free') into v_tier from public.user_entitlements where user_id = r.id;
    v_tier := coalesce(v_tier,'free');

    v_days_since := case when v_last_active is null then 999 else (current_date - v_last_active) end;
    select extract(day from (now() - created_at))::int into v_account_age
      from public.profiles where id = r.id;
    v_account_age := coalesce(v_account_age,0);

    v_score := (v_attempts * 1.0) + (v_acc * 50.0) + (v_streak * 2.0) + (v_xp / 100.0) - (v_days_since * 0.5);

    if v_account_age <= 3 and v_attempts < 3 then
      v_label := 'new_user';
    elsif v_days_since >= 21 then
      v_label := 'dormant';
    elsif v_days_since >= 7 then
      v_label := 'at_risk';
    elsif v_tier <> 'free' then
      v_label := 'high_performer';
    elsif v_acc >= 0.75 and v_attempts >= 8 then
      v_label := 'high_performer';
    elsif v_streak >= 5 and v_attempts >= 5 then
      v_label := 'consistent_learner';
    elsif v_attempts >= 10 and v_acc >= 0.5 and v_tier = 'free' then
      v_label := 'premium_candidate';
    elsif v_attempts >= 3 and v_acc >= 0.55 then
      v_label := 'improving';
    else
      v_label := 'struggling';
    end if;

    v_signals := jsonb_build_object(
      'attempts_30d', v_attempts,
      'avg_accuracy_30d', v_acc,
      'current_streak', v_streak,
      'xp', v_xp,
      'days_since_active', v_days_since,
      'tier', v_tier,
      'account_age_days', v_account_age
    );

    insert into public.user_cohorts(user_id, label, score, signals, labeled_at)
    values (r.id, v_label, v_score, v_signals, now())
    on conflict (user_id) do update
      set label = excluded.label,
          score = excluded.score,
          signals = excluded.signals,
          labeled_at = excluded.labeled_at;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.kpi_cohort_distribution()
returns table(label public.cohort_label, users int, avg_score numeric)
language sql stable security definer set search_path = public as $$
  select label, count(*)::int, round(avg(score)::numeric,1)
  from public.user_cohorts group by label order by 2 desc
$$;
