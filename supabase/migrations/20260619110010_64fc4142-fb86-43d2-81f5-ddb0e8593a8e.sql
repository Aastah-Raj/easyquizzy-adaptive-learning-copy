
create or replace function public.kpi_cohort_trends(
  _from timestamptz default (now() - interval '14 days'),
  _to   timestamptz default now(),
  _exam_type text default null,
  _difficulty text default null,
  _tier text default null  -- 'free' | 'premium' | 'pro' | null
)
returns table(
  day date,
  label public.cohort_label,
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
    from attempts_f where status='submitted' group by user_id
  ),
  cohort_users as (
    select uc.user_id, uc.label
    from public.user_cohorts uc
    left join user_acc ua on ua.user_id = uc.user_id
    left join public.user_entitlements ue on ue.user_id = uc.user_id
    where (_difficulty is null
        or (_difficulty='easy'   and ua.avg_acc >= 0.7)
        or (_difficulty='medium' and ua.avg_acc >= 0.4 and ua.avg_acc < 0.7)
        or (_difficulty='hard'   and ua.avg_acc <  0.4))
      and (_tier is null
        or (_tier = 'free' and (ue.tier is null or ue.tier = 'free'))
        or (_tier <> 'free' and ue.tier = _tier))
  ),
  days as (
    select d::date as day
    from generate_series(_from::date, _to::date, interval '1 day') d
  ),
  cohort_size as (
    select label, count(*)::numeric as n from cohort_users group by label
  ),
  per_day as (
    select d.day, c.label,
      count(*) filter (where a.status='submitted')::numeric as submitted,
      count(a.id)::numeric as started,
      percentile_cont(0.5) within group (order by a.score)
        filter (where a.status='submitted') as median_score
    from days d
    cross join cohort_size cs
    join cohort_users c on c.label = cs.label
    left join attempts_f a
      on a.user_id = c.user_id
     and a.started_at::date = d.day
    group by d.day, c.label
  ),
  retention as (
    select d.day, c.label,
      count(distinct case when s.last_active_date between (d.day - 7) and d.day
                          then c.user_id end)::numeric as active
    from days d
    cross join cohort_users c
    left join public.user_stats s on s.user_id = c.user_id
    group by d.day, c.label
  )
  select
    p.day, p.label,
    case when p.started > 0 then round((p.submitted / p.started) * 100, 1) else 0 end,
    coalesce(round(p.median_score::numeric, 1), 0),
    case when cs.n > 0 then round((r.active / cs.n) * 100, 1) else 0 end
  from per_day p
  join cohort_size cs on cs.label = p.label
  join retention r on r.day = p.day and r.label = p.label
  order by p.day, p.label;
$$;

revoke execute on function public.kpi_cohort_trends(timestamptz, timestamptz, text, text, text) from public, anon, authenticated;
