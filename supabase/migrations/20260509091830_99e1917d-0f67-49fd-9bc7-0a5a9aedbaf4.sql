
create table public.user_stats (
  user_id uuid primary key,
  xp int not null default 0,
  level int not null default 1,
  current_streak int not null default 0,
  longest_streak int not null default 0,
  last_active_date date,
  weekly_xp int not null default 0,
  week_start date not null default date_trunc('week', now())::date,
  league text not null default 'bronze',
  updated_at timestamptz not null default now()
);
alter table public.user_stats enable row level security;
create policy "stats select own" on public.user_stats for select to authenticated using (auth.uid() = user_id);
create policy "stats update own" on public.user_stats for update to authenticated using (auth.uid() = user_id);
create policy "stats insert own" on public.user_stats for insert to authenticated with check (auth.uid() = user_id);
create policy "stats select all leaderboard" on public.user_stats for select to authenticated using (true);

create table public.badges (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  description text not null,
  icon text not null default 'award',
  criteria jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.badges enable row level security;
create policy "badges read all" on public.badges for select to authenticated using (true);
create policy "badges admin write" on public.badges for all to authenticated using (has_role(auth.uid(),'admin')) with check (has_role(auth.uid(),'admin'));

create table public.user_badges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  badge_id uuid not null references public.badges(id) on delete cascade,
  earned_at timestamptz not null default now(),
  unique(user_id, badge_id)
);
alter table public.user_badges enable row level security;
create policy "ub select own" on public.user_badges for select to authenticated using (auth.uid() = user_id);
create policy "ub insert own" on public.user_badges for insert to authenticated with check (auth.uid() = user_id);

create table public.xp_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  amount int not null,
  reason text not null,
  attempt_id uuid,
  created_at timestamptz not null default now()
);
alter table public.xp_events enable row level security;
create policy "xpe select own" on public.xp_events for select to authenticated using (auth.uid() = user_id);
create policy "xpe insert own" on public.xp_events for insert to authenticated with check (auth.uid() = user_id);

create index xp_events_user_idx on public.xp_events(user_id, created_at desc);
create index user_stats_xp_idx on public.user_stats(xp desc);
create index user_stats_weekly_idx on public.user_stats(league, weekly_xp desc);

-- Award XP function (atomic streak + level + league)
create or replace function public.award_xp(_user_id uuid, _amount int, _reason text, _attempt_id uuid default null)
returns public.user_stats
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.user_stats;
  today date := current_date;
  new_streak int;
  new_level int;
  new_league text;
  cur_week date := date_trunc('week', now())::date;
begin
  insert into public.user_stats(user_id) values (_user_id) on conflict (user_id) do nothing;
  select * into s from public.user_stats where user_id = _user_id for update;

  -- streak
  if s.last_active_date is null then
    new_streak := 1;
  elsif s.last_active_date = today then
    new_streak := s.current_streak;
  elsif s.last_active_date = today - 1 then
    new_streak := s.current_streak + 1;
  else
    new_streak := 1;
  end if;

  -- weekly reset
  if s.week_start <> cur_week then
    s.weekly_xp := 0;
    s.week_start := cur_week;
  end if;

  s.xp := s.xp + greatest(_amount,0);
  s.weekly_xp := s.weekly_xp + greatest(_amount,0);
  new_level := 1 + floor(sqrt(s.xp::numeric / 100.0))::int;
  new_league := case
    when s.xp >= 25000 then 'diamond'
    when s.xp >= 10000 then 'platinum'
    when s.xp >= 3000 then 'gold'
    when s.xp >= 800 then 'silver'
    else 'bronze' end;

  update public.user_stats
    set xp = s.xp,
        weekly_xp = s.weekly_xp,
        week_start = s.week_start,
        level = new_level,
        current_streak = new_streak,
        longest_streak = greatest(s.longest_streak, new_streak),
        last_active_date = today,
        league = new_league,
        updated_at = now()
    where user_id = _user_id
    returning * into s;

  insert into public.xp_events(user_id, amount, reason, attempt_id)
    values (_user_id, _amount, _reason, _attempt_id);

  return s;
end $$;

grant execute on function public.award_xp(uuid,int,text,uuid) to authenticated;

-- Extend handle_new_user to seed stats
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'display_name', new.raw_user_meta_data->>'name', split_part(new.email,'@',1)),
    new.raw_user_meta_data->>'avatar_url'
  )
  on conflict (id) do nothing;

  insert into public.user_roles (user_id, role) values (new.id, 'user') on conflict do nothing;
  insert into public.user_skill_profile (user_id) values (new.id) on conflict do nothing;
  insert into public.user_stats (user_id) values (new.id) on conflict do nothing;
  return new;
end $$;
