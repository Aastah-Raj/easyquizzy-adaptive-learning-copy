
drop function if exists public.kpi_cohort_metrics();
drop function if exists public.kpi_cohort_metrics(timestamptz, timestamptz, text, text);

create or replace function public.kpi_cohort_metrics(
  _from timestamptz default (now() - interval '30 days'),
  _to   timestamptz default now(),
  _exam_type text default null,
  _difficulty text default null  -- 'easy' | 'medium' | 'hard' | null
)
returns table(
  label public.cohort_label,
  users int,
  completion_rate numeric,
  median_score numeric,
  retention_7d numeric
)
language sql stable security definer set search_path = public as $$
  with attempts_f as (
    select a.*
    from public.exam_attempts a
    where a.started_at >= _from
      and a.started_at <= _to
      and (_exam_type is null or a.exam_type = _exam_type)
  ),
  user_acc as (
    select user_id, avg(accuracy)::numeric as avg_acc
    from attempts_f where status='submitted'
    group by user_id
  ),
  c as (
    select uc.user_id, uc.label
    from public.user_cohorts uc
    left join user_acc ua on ua.user_id = uc.user_id
    where _difficulty is null
       or (_difficulty = 'easy'   and ua.avg_acc >= 0.7)
       or (_difficulty = 'medium' and ua.avg_acc >= 0.4 and ua.avg_acc < 0.7)
       or (_difficulty = 'hard'   and ua.avg_acc <  0.4)
  ),
  att as (
    select c.label,
      count(*) filter (where a.status='submitted')::numeric as submitted,
      count(a.id)::numeric as started,
      percentile_cont(0.5) within group (order by a.score)
        filter (where a.status='submitted') as median_score
    from c
    left join attempts_f a on a.user_id = c.user_id
    group by c.label
  ),
  ret as (
    select c.label,
      count(distinct c.user_id)::numeric as total,
      count(distinct case when s.last_active_date >= current_date - 7 then c.user_id end)::numeric as active
    from c
    left join public.user_stats s on s.user_id = c.user_id
    group by c.label
  )
  select
    att.label,
    ret.total::int as users,
    case when att.started > 0 then round((att.submitted / att.started) * 100, 1) else 0 end,
    coalesce(round(att.median_score::numeric, 1), 0),
    case when ret.total > 0 then round((ret.active / ret.total) * 100, 1) else 0 end
  from att join ret on ret.label = att.label
  where ret.total > 0
  order by users desc;
$$;

revoke execute on function public.kpi_cohort_metrics(timestamptz, timestamptz, text, text) from public, anon, authenticated;

-- Helper: list distinct exam types for the filter dropdown
create or replace function public.kpi_exam_types()
returns table(exam_type text)
language sql stable security definer set search_path = public as $$
  select distinct exam_type from public.exam_attempts
  where exam_type is not null order by 1
$$;

revoke execute on function public.kpi_exam_types() from public, anon, authenticated;
