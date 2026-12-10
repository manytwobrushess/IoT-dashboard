-- =====================================================================
--  IoT Dashboard - Supabase setup
--  Run this ONCE: Supabase dashboard -> SQL Editor -> New query -> paste -> Run
-- =====================================================================

-- 1. One table for all 5 sensors ---------------------------------------
create table if not exists public.readings (
  id          bigint generated always as identity primary key,
  dedup_id    text        not null unique,      -- ChirpStack deduplicationId (stops duplicates)
  device      text        not null,             -- e.g. WATER_QUALITY_EAB3
  sensor_type text        not null,             -- water | co2 | vibration
  ts          timestamptz not null,             -- reading time (from the message)
  data        jsonb       not null,             -- decoded values ("object" in the message)
  rssi        real,
  snr         real,
  f_cnt       integer,
  collector   text,                             -- who saved it (e.g. "ali-laptop", "mei-phone")
  inserted_at timestamptz not null default now()
);

create index if not exists readings_device_ts on public.readings (device, ts desc);
create index if not exists readings_ts        on public.readings (ts desc);

-- 2. Security: anyone with the public (anon) key may READ and INSERT,
--    but nobody can UPDATE or DELETE from the browser. ---------------
alter table public.readings enable row level security;

drop policy if exists "anon can read"   on public.readings;
drop policy if exists "anon can insert" on public.readings;

create policy "anon can read"   on public.readings for select to anon, authenticated using (true);
create policy "anon can insert" on public.readings for insert to anon, authenticated with check (true);

-- 3. Handy views with real columns (use these in charts / Grafana) -------
create or replace view public.v_co2 with (security_invoker = true) as
select ts, device,
       (data->>'co2')::real         as co2_ppm,
       (data->>'temperature')::real as temperature_c,
       (data->>'humidity')::real    as humidity_pct,
       (data->>'pressure')::real    as pressure_hpa,
       rssi, snr
from public.readings where sensor_type = 'co2';

create or replace view public.v_water with (security_invoker = true) as
select ts, device,
       (data->>'probe1_temp_C')::real   as probe1_temp_c,
       (data->>'probe2_temp_C')::real   as probe2_temp_c,
       (data->>'probe3_temp_C')::real   as probe3_temp_c,
       (data->>'probe1_val1_raw')::real as probe1_val1_raw,
       (data->>'probe1_val2_raw')::real as probe1_val2_raw,
       (data->>'probe2_val_raw')::real  as probe2_val_raw,
       (data->>'probe3_val_raw')::real  as probe3_val_raw,
       (data->>'BatV')::real            as battery_v,
       rssi, snr
from public.readings where sensor_type = 'water';

create or replace view public.v_vibration with (security_invoker = true) as
select ts, device,
       (data->>'vib_count')::int  as vib_count,
       (data->>'work_min')::int   as work_min,
       (data->>'Alarm')           as alarm,
       (data->>'BatV')::real      as battery_v,
       rssi, snr
from public.readings where sensor_type = 'vibration';

-- 4. Coverage check: how many readings and hours we collected per day ------
--    (proves the "2 hours per day for 3 weeks" requirement)
create or replace view public.v_daily_coverage with (security_invoker = true) as
select (ts at time zone 'Asia/Kuala_Lumpur')::date as day_myt,
       count(*)                                     as readings,
       count(distinct date_trunc('hour', ts))       as hours_with_data
from public.readings
group by 1
order by 1;
