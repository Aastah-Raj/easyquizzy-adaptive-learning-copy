
create or replace function public.kpi_cohort_metrics()
returns table(
  label public.cohort_label,
  users int,
  completion_rate numeric,
  median_score numeric,
  retention_7d numeric
)
language sql stable security definer set search_path = public as $$
  with c as (
    select user_id, label from public.user_cohorts
  ),
  att as (
    select c.label,
      count(*) filter (where a.status='submitted')::numeric as submitted,
      count(*)::numeric as started,
      percentile_cont(0.5) within group (order by a.score)
        filter (where a.status='submitted') as median_score
    from c
    left join public.exam_attempts a
      on a.user_id = c.user_id
     and a.started_at >= now() - interval '30 days'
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
    case when att.started > 0
         then round((att.submitted / att.started) * 100, 1)
         else 0 end as completion_rate,
    coalesce(round(att.median_score::numeric, 1), 0) as median_score,
    case when ret.total > 0
         then round((ret.active / ret.total) * 100, 1)
         else 0 end as retention_7d
  from att join ret on ret.label = att.label
  order by users desc;
$$;

revoke execute on function public.kpi_cohort_metrics() from public, anon, authenticated;
