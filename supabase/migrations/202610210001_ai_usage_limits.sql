-- One short transaction reserves each outbound Gemini call, including retries.
-- Only the server-side service role may inspect counters or execute this RPC.
CREATE TABLE public.ai_usage_windows (
  owner_id uuid NOT NULL,
  window_kind text NOT NULL CHECK (window_kind IN ('account_minute', 'account_day', 'project_minute', 'project_day')),
  window_start timestamptz NOT NULL,
  request_count integer NOT NULL CHECK (request_count > 0),
  PRIMARY KEY (owner_id, window_kind, window_start)
);

ALTER TABLE public.ai_usage_windows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_usage_windows FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.ai_usage_windows TO service_role;

CREATE FUNCTION public.reserve_ai_usage(
  p_user_id uuid,
  p_account_minute_limit integer,
  p_account_day_limit integer,
  p_project_minute_limit integer,
  p_project_day_limit integer
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  minute_start timestamptz := date_trunc('minute', now());
  day_start timestamptz := date_trunc('day', now() AT TIME ZONE 'America/Los_Angeles') AT TIME ZONE 'America/Los_Angeles';
  next_day timestamptz := (date_trunc('day', now() AT TIME ZONE 'America/Los_Angeles') + interval '1 day') AT TIME ZONE 'America/Los_Angeles';
  project_owner constant uuid := '00000000-0000-0000-0000-000000000000';
BEGIN
  IF p_user_id IS NULL OR p_user_id = project_owner
     OR p_account_minute_limit IS NULL OR p_account_day_limit IS NULL
     OR p_project_minute_limit IS NULL OR p_project_day_limit IS NULL
     OR p_account_minute_limit NOT BETWEEN 1 AND 10000
     OR p_account_day_limit NOT BETWEEN 1 AND 1000000
     OR p_project_minute_limit NOT BETWEEN 1 AND 10000
     OR p_project_day_limit NOT BETWEEN 1 AND 1000000 THEN
    RAISE EXCEPTION 'Invalid AI usage reservation' USING ERRCODE = '22023';
  END IF;

  -- The minute lock serializes the checks and increments across every function
  -- instance. It is transaction-scoped and released before calling Gemini.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ai_usage:' || minute_start::text, 0));

  IF COALESCE((SELECT request_count FROM public.ai_usage_windows
               WHERE owner_id = project_owner AND window_kind = 'project_day' AND window_start = day_start), 0)
     >= p_project_day_limit
     OR COALESCE((SELECT request_count FROM public.ai_usage_windows
               WHERE owner_id = p_user_id AND window_kind = 'account_day' AND window_start = day_start), 0)
     >= p_account_day_limit THEN
    RETURN GREATEST(1, CEIL(EXTRACT(EPOCH FROM next_day - now()))::integer);
  END IF;

  IF COALESCE((SELECT request_count FROM public.ai_usage_windows
               WHERE owner_id = project_owner AND window_kind = 'project_minute' AND window_start = minute_start), 0)
     >= p_project_minute_limit
     OR COALESCE((SELECT request_count FROM public.ai_usage_windows
                  WHERE owner_id = p_user_id AND window_kind = 'account_minute' AND window_start = minute_start), 0)
        >= p_account_minute_limit THEN
    RETURN GREATEST(1, CEIL(EXTRACT(EPOCH FROM minute_start + interval '1 minute' - now()))::integer);
  END IF;

  INSERT INTO public.ai_usage_windows (owner_id, window_kind, window_start, request_count)
  VALUES (project_owner, 'project_minute', minute_start, 1),
         (project_owner, 'project_day', day_start, 1),
         (p_user_id, 'account_minute', minute_start, 1),
         (p_user_id, 'account_day', day_start, 1)
  ON CONFLICT (owner_id, window_kind, window_start)
  DO UPDATE SET request_count = public.ai_usage_windows.request_count + 1;

  RETURN 0;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_ai_usage(uuid, integer, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_ai_usage(uuid, integer, integer, integer, integer) TO service_role;
