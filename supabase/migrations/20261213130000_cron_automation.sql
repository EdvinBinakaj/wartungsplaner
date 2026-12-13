-- =====================================================================
-- Zeitgesteuerte Automatik (pg_cron + pg_net)
-- Ruft alle 15 Minuten die Edge Function "automation" auf.
--
-- VORHER: Edge Function deployen und CRON_SECRET setzen (siehe README).
-- Platzhalter <PROJECT_REF> und <CRON_SECRET> unten ersetzen.
-- Das Geheimnis wird im Supabase Vault gespeichert, nicht im Klartext im Job.
-- =====================================================================
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Geheimnis im Vault ablegen (bei erneutem Ausführen aktualisieren)
do $$
begin
  if exists (select 1 from vault.secrets where name = 'wartung_cron_secret') then
    perform vault.update_secret(
      (select id from vault.secrets where name = 'wartung_cron_secret'),
      '<CRON_SECRET>');
  else
    perform vault.create_secret('<CRON_SECRET>', 'wartung_cron_secret');
  end if;
end $$;

select cron.unschedule('wartung-automation')
where exists (select 1 from cron.job where jobname = 'wartung-automation');

select cron.schedule(
  'wartung-automation',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/automation',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'wartung_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);
