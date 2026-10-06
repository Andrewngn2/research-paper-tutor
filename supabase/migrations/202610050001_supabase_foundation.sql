-- Foundation-only connectivity check. It creates no persisted user records.
CREATE OR REPLACE FUNCTION public.verify_database_access()
RETURNS boolean
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT true;
$$;

-- The function is reachable through PostgREST's public schema, but executable
-- only with the server-side service role credential used by the dev check.
REVOKE ALL ON FUNCTION public.verify_database_access() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.verify_database_access() FROM anon;
REVOKE ALL ON FUNCTION public.verify_database_access() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.verify_database_access() TO service_role;
