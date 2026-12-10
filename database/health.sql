-- =====================================================================
--  Health check: storage + daily collection hours
--  Run this ONCE in Supabase: SQL Editor -> New query -> paste -> Run
--  (safe to run again)
-- =====================================================================

-- Collected hours per day (Malaysia time).
-- Counts the time between consecutive readings, ignoring gaps longer than
-- 15 minutes (= nobody was collecting). So 2 h of collecting = ~2.0 h.
create or replace function public.daily_collection()
returns table (day_myt date, readings bigint, collected_hours numeric)
language sql stable security definer set search_path = public as $$
  with t as (                       -- one timestamp per message time, all sensors together
    select distinct ts from readings
  ), g as (
    select ts,
           (ts at time zone 'Asia/Kuala_Lumpur')::date as d,
           ts - lag(ts) over (order by ts)              as gap
    from t
  ), h as (
    select d, round(sum(case when gap <= interval '15 minutes'
                             then extract(epoch from gap) else 0 end) / 3600.0, 2) as hrs
    from g group by d
  ), c as (
    select (ts at time zone 'Asia/Kuala_Lumpur')::date as d, count(*) as n
    from readings group by 1
  )
  select c.d, c.n, coalesce(h.hrs, 0) from c left join h on h.d = c.d order by c.d;
$$;

-- One call that returns everything the dashboard / GitHub check needs.
create or replace function public.db_health()
returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'checked_at',   now(),
    'db_size_mb',   round(pg_database_size(current_database()) / 1048576.0, 1),
    'limit_mb',     500,
    'total_rows',   (select count(*) from readings),
    'today_myt',    (now() at time zone 'Asia/Kuala_Lumpur')::date,
    'today_hours',  coalesce((select collected_hours from daily_collection()
                              where day_myt = (now() at time zone 'Asia/Kuala_Lumpur')::date), 0),
    'days_ok',      (select count(*) from daily_collection() where collected_hours >= 2),
    'days',         (select coalesce(json_agg(json_build_object(
                        'day', day_myt, 'readings', readings, 'hours', collected_hours)
                        order by day_myt), '[]'::json) from daily_collection())
  );
$$;

grant execute on function public.daily_collection() to anon, authenticated;
grant execute on function public.db_health()        to anon, authenticated;

-- Try it:
-- select public.db_health();
-- select * from public.daily_collection();
