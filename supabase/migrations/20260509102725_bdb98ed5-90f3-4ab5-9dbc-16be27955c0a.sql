-- Safe parameterized analytics functions, admin-only EXECUTE

create or replace function public.kpi_dau(_days int default 14)
returns table(day date, active_users int)
language sql stable security definer set search_path = public as $$
  select d::date as day,
    coalesce(count(distinct e.user_id), 0)::int as active_users
  from generate_series(current_date - (_days - 1), current_date, '1 day') d
  left join public.xp_events e on e.created_at::date = d::date
  group by d order by d
$$;

create or replace function public.kpi_exam_topics(_days int default 30)
returns table(topic text, attempts int, avg_accuracy numeric, avg_score numeric)
language sql stable security definer set search_path = public as $$
  select coalesce(topic,'(none)') as topic,
    count(*)::int as attempts,
    round(avg(accuracy)::numeric, 3) as avg_accuracy,
    round(avg(score)::numeric, 1) as avg_score
  from public.exam_attempts
  where status='submitted' and submitted_at >= now() - make_interval(days => _days)
  group by 1 order by attempts desc limit 25
$$;

create or replace function public.kpi_top_users(_limit int default 10)
returns table(user_id uuid, display_name text, xp int, level int, league text, current_streak int)
language sql stable security definer set search_path = public as $$
  select s.user_id, p.display_name, s.xp, s.level, s.league, s.current_streak
  from public.user_stats s
  left join public.profiles p on p.id = s.user_id
  order by s.xp desc limit _limit
$$;

create or replace function public.kpi_bank_coverage()
returns table(topic text, difficulty int, n int)
language sql stable security definer set search_path = public as $$
  select topic, difficulty, count(*)::int as n
  from public.question_bank where approved = true
  group by topic, difficulty order by topic, difficulty
$$;

create or replace function public.kpi_gk_engagement(_days int default 14)
returns table(day date, attempts int, avg_score numeric)
language sql stable security definer set search_path = public as $$
  select d::date as day,
    count(a.id)::int as attempts,
    coalesce(round(avg(a.score)::numeric, 2), 0) as avg_score
  from generate_series(current_date - (_days - 1), current_date, '1 day') d
  left join public.gk_attempts a on a.completed_at::date = d::date
  group by d order by d
$$;

create or replace function public.kpi_overview()
returns table(
  total_users int, total_attempts int, total_questions int,
  total_xp_awarded bigint, dau_today int, weekly_active int
)
language sql stable security definer set search_path = public as $$
  select
    (select count(*) from public.profiles)::int,
    (select count(*) from public.exam_attempts where status='submitted')::int,
    (select count(*) from public.question_bank where approved)::int,
    (select coalesce(sum(amount),0) from public.xp_events)::bigint,
    (select count(distinct user_id) from public.xp_events where created_at::date = current_date)::int,
    (select count(distinct user_id) from public.xp_events where created_at >= now() - interval '7 days')::int
$$;

revoke execute on function public.kpi_dau(int), public.kpi_exam_topics(int),
  public.kpi_top_users(int), public.kpi_bank_coverage(),
  public.kpi_gk_engagement(int), public.kpi_overview() from public, anon, authenticated;
