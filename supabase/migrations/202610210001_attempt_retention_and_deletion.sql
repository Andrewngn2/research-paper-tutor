-- Account owners may delete their attempts through server routes only.
-- The secret service role stays server-side; anon/authenticated retain no direct table grants.
ALTER TABLE public.question_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.question_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.question_attempts TO service_role;

-- Daily retention sweep bounds saved attempt lifetime to 90 days plus one day.
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
GRANT USAGE ON SCHEMA cron TO postgres;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA cron TO postgres;
SELECT cron.schedule(
  'research-paper-tutor-attempt-retention',
  '0 2 * * *',
  $$DELETE FROM public.question_attempts WHERE created_at < now() - interval '90 days'$$
);
