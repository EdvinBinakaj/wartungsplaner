-- =====================================================================
-- Wartungsmanager – Basis-Migration (rein additiv, idempotent)
--
-- * Erteilt der API (authenticated / service_role) Zugriff auf die
--   bestehenden Tabellen. "anon" erhält bewusst KEINEN Zugriff.
-- * Aktiviert RLS und legt Owner-Policies an – aber nur für Tabellen,
--   die noch keine eigene Policy besitzen.
-- * Ergänzt Spalten / Tabellen für Idempotenz, Automatisierung,
--   sichere Token-Speicherung, Kundenbestätigung und Fehlerübersicht.
--
-- Löscht oder überschreibt keine bestehenden Tabellen oder Daten.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Neue Spalten an bestehenden Tabellen
-- ---------------------------------------------------------------------
alter table public.profiles
  add column if not exists logo_path text,
  add column if not exists default_duration_minutes integer not null default 90,
  add column if not exists default_interval_months integer not null default 12,
  add column if not exists default_lead_days integer not null default 30,
  add column if not exists auto_schedule_enabled boolean not null default true,
  add column if not exists default_channel public.notification_channel not null default 'email';

alter table public.appointments
  -- Fälligkeitsperiode, für die der Termin angelegt wurde (Idempotenz der Automatik)
  add column if not exists period_due_date date,
  -- Schlüssel gegen doppeltes Speichern bei manueller Anlage
  add column if not exists idempotency_key text,
  -- Kundenbestätigung per sicherem Link (nur Hash wird gespeichert)
  add column if not exists confirmation_token_hash text,
  add column if not exists customer_response text
    check (customer_response in ('confirmed', 'reschedule_requested', 'cancel_requested')),
  add column if not exists customer_response_note text,
  add column if not exists customer_response_at timestamptz,
  -- Google-Kalender: zuletzt gesehener Stand, um Sync-Schleifen zu verhindern
  add column if not exists calendar_event_etag text,
  add column if not exists calendar_last_error text,
  add column if not exists internal_notes text,
  add column if not exists reminder_sent_at timestamptz;

alter table public.maintenance_plans
  add column if not exists scheduling_status text not null default 'ok'
    check (scheduling_status in ('ok', 'needs_manual')),
  add column if not exists scheduling_note text,
  add column if not exists last_scheduling_attempt_at timestamptz;

alter table public.notification_logs
  add column if not exists dedupe_key text,
  add column if not exists next_retry_at timestamptz,
  add column if not exists template_key text;

alter table public.notification_preferences
  add column if not exists templates jsonb not null default '{}'::jsonb,
  add column if not exists send_report_to_customer boolean not null default true;

-- ---------------------------------------------------------------------
-- 2. Neue Tabellen
-- ---------------------------------------------------------------------

-- OAuth-Tokens & API-Schlüssel der Integrationen. RLS ohne Policies =>
-- nur der Server (service_role) kann lesen/schreiben, nie der Browser.
create table if not exists public.integration_secrets (
  integration_id uuid primary key references public.integrations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  secrets jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Manuelle Aufgaben (z.B. Kunde ohne Kommunikationskanal / Einwilligung)
create table if not exists public.manual_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  customer_id uuid references public.customers (id) on delete cascade,
  appointment_id uuid references public.appointments (id) on delete cascade,
  maintenance_plan_id uuid references public.maintenance_plans (id) on delete cascade,
  task_type text not null,
  title text not null,
  details text,
  status text not null default 'open' check (status in ('open', 'done', 'dismissed')),
  dedupe_key text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- Zentrale Fehler- und Ereignisübersicht (Automatik, Kalender, Versand)
create table if not exists public.system_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null,          -- z.B. calendar_sync, scheduling, notification
  severity text not null default 'error' check (severity in ('info', 'warning', 'error')),
  message text not null,
  customer_id uuid references public.customers (id) on delete set null,
  appointment_id uuid references public.appointments (id) on delete set null,
  maintenance_plan_id uuid references public.maintenance_plans (id) on delete set null,
  notification_log_id uuid references public.notification_logs (id) on delete set null,
  details jsonb not null default '{}'::jsonb,
  retry_count integer not null default 0,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

-- Protokoll der Automatik-Läufe
create table if not exists public.automation_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete cascade,
  trigger text not null default 'cron',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  plans_checked integer not null default 0,
  appointments_created integer not null default 0,
  needs_manual integer not null default 0,
  notifications_sent integer not null default 0,
  errors integer not null default 0,
  summary jsonb not null default '{}'::jsonb
);

-- ---------------------------------------------------------------------
-- 3. Idempotenz: eindeutige Indizes
-- ---------------------------------------------------------------------
create unique index if not exists appointments_plan_period_uniq
  on public.appointments (maintenance_plan_id, period_due_date)
  where maintenance_plan_id is not null
    and period_due_date is not null
    and status <> 'cancelled';

create unique index if not exists appointments_idempotency_uniq
  on public.appointments (user_id, idempotency_key)
  where idempotency_key is not null;

create unique index if not exists appointments_confirmation_token_uniq
  on public.appointments (confirmation_token_hash)
  where confirmation_token_hash is not null;

create unique index if not exists notification_logs_dedupe_uniq
  on public.notification_logs (user_id, dedupe_key)
  where dedupe_key is not null;

create unique index if not exists manual_tasks_dedupe_uniq
  on public.manual_tasks (user_id, dedupe_key)
  where dedupe_key is not null;

create unique index if not exists customers_number_uniq
  on public.customers (user_id, customer_number)
  where customer_number is not null and customer_number <> '';

create unique index if not exists integrations_user_provider_uniq
  on public.integrations (user_id, provider);

-- Hilfreiche Indizes für Abfragen
create index if not exists appointments_user_starts_idx on public.appointments (user_id, starts_at);
create index if not exists appointments_calendar_event_idx on public.appointments (calendar_event_id);
create index if not exists plans_user_due_idx on public.maintenance_plans (user_id, next_due_date);
create index if not exists heating_systems_customer_idx on public.heating_systems (customer_id);
create index if not exists notification_logs_status_idx on public.notification_logs (status, next_retry_at);
create index if not exists system_events_user_open_idx on public.system_events (user_id, resolved_at);

-- ---------------------------------------------------------------------
-- 4. API-Rechte (anon bekommt nichts)
-- ---------------------------------------------------------------------
grant usage on schema public to authenticated, service_role;

do $$
declare
  t text;
  tables text[] := array[
    'profiles', 'employees', 'customers', 'heating_systems', 'maintenance_plans',
    'appointments', 'maintenance_reports', 'maintenance_report_items',
    'notification_preferences', 'notification_logs', 'integrations', 'working_hours',
    'blocked_times', 'attachments', 'audit_logs', 'manual_tasks', 'system_events',
    'automation_runs', 'integration_secrets'
  ];
begin
  foreach t in array tables loop
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    if t not in ('integration_secrets', 'automation_runs') then
      execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    end if;
  end loop;
end $$;

grant select on public.automation_runs to authenticated;

-- ---------------------------------------------------------------------
-- 5. Row Level Security
--    Aktiviert RLS überall. Owner-Policies werden nur angelegt, wenn die
--    Tabelle noch keine einzige Policy hat (bestehende bleiben unberührt).
-- ---------------------------------------------------------------------
do $$
declare
  t text;
  owner_col text;
  tables text[] := array[
    'profiles', 'employees', 'customers', 'heating_systems', 'maintenance_plans',
    'appointments', 'maintenance_reports', 'maintenance_report_items',
    'notification_preferences', 'notification_logs', 'integrations', 'working_hours',
    'blocked_times', 'attachments', 'audit_logs', 'manual_tasks', 'system_events',
    'automation_runs', 'integration_secrets'
  ];
begin
  foreach t in array tables loop
    execute format('alter table public.%I enable row level security', t);

    -- integration_secrets: absichtlich ohne Policy (nur service_role)
    continue when t = 'integration_secrets';

    if not exists (
      select 1 from pg_policies where schemaname = 'public' and tablename = t
    ) then
      owner_col := case when t = 'profiles' then 'id' else 'user_id' end;
      if t = 'automation_runs' then
        execute format(
          'create policy %I on public.%I for select to authenticated using (%I = (select auth.uid()))',
          t || '_owner_select', t, owner_col);
      else
        execute format(
          'create policy %I on public.%I for all to authenticated using (%I = (select auth.uid())) with check (%I = (select auth.uid()))',
          t || '_owner_all', t, owner_col, owner_col);
      end if;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 6. Storage: privater Bucket maintenance-files
--    Keine Policy auf storage.objects (gehört supabase_storage_admin).
--    Zugriff erfolgt ausschließlich serverseitig: Der App-Server prüft
--    die Sitzung und den Pfad <user_id>/... und erstellt kurzlebige
--    Signed URLs.
-- ---------------------------------------------------------------------

-- ---------------------------------------------------------------------
-- 7. Diagnose: zeigt den Sicherheitsstatus nach der Migration
--    (Ergebnis bitte als supabase/schema-info.json speichern)
-- ---------------------------------------------------------------------
select jsonb_build_object(
  'rls', (
    select jsonb_object_agg(c.relname, c.relrowsecurity)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
  ),
  'policies', (
    select jsonb_agg(jsonb_build_object(
      'schema', schemaname, 'table', tablename, 'name', policyname,
      'cmd', cmd, 'roles', roles, 'using', qual, 'check', with_check))
    from pg_policies where schemaname in ('public', 'storage')
  ),
  'foreign_keys', (
    select jsonb_agg(jsonb_build_object(
      'table', conrelid::regclass::text, 'def', pg_get_constraintdef(oid)))
    from pg_constraint
    where contype = 'f' and connamespace = 'public'::regnamespace
  ),
  'unique', (
    select jsonb_agg(jsonb_build_object('index', indexrelid::regclass::text, 'def', pg_get_indexdef(indexrelid)))
    from pg_index i join pg_class c on c.oid = i.indrelid
    where c.relnamespace = 'public'::regnamespace and i.indisunique
  ),
  'triggers', (
    select jsonb_agg(jsonb_build_object(
      'table', tgrelid::regclass::text, 'name', tgname, 'def', pg_get_triggerdef(oid)))
    from pg_trigger
    where not tgisinternal
      and tgrelid in (select oid from pg_class
                      where relnamespace in ('public'::regnamespace, 'auth'::regnamespace))
  ),
  'extensions', (select jsonb_agg(extname) from pg_extension)
) as schema_info;
