-- Generated output is private to an account and immutable once ready. A pending
-- row is a durable lease, not an in-process lock. No provider call occurs in SQL.
CREATE TABLE public.paper_generation_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  paper_id text NOT NULL,
  section_id text NOT NULL CHECK (length(section_id) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('guide', 'questions')),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  request_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  model text NOT NULL CHECK (length(model) BETWEEN 1 AND 160),
  prompt_version text NOT NULL CHECK (length(prompt_version) BETWEEN 1 AND 80),
  schema_version text NOT NULL CHECK (length(schema_version) BETWEEN 1 AND 80),
  status text NOT NULL CHECK (status IN ('pending', 'ready', 'failed', 'interrupted')),
  lease_token uuid NOT NULL DEFAULT gen_random_uuid(),
  lease_expires_at timestamptz NOT NULL DEFAULT (now() + interval '5 minutes'),
  content jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  FOREIGN KEY (user_id, paper_id) REFERENCES public.paper_workspaces(user_id, id) ON DELETE CASCADE,
  UNIQUE (user_id, request_id),
  UNIQUE (user_id, paper_id, section_id, kind, version),
  CHECK ((status = 'ready' AND content IS NOT NULL AND completed_at IS NOT NULL)
      OR (status <> 'ready' AND content IS NULL AND completed_at IS NULL))
);

CREATE UNIQUE INDEX paper_generation_one_pending_idx
  ON public.paper_generation_versions (user_id, paper_id, section_id, kind)
  WHERE status = 'pending';
CREATE INDEX paper_generation_cache_lookup_idx
  ON public.paper_generation_versions (user_id, paper_id, section_id, kind, fingerprint, version DESC)
  WHERE status = 'ready';

ALTER TABLE public.paper_generation_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.paper_generation_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.paper_generation_versions TO service_role;

CREATE FUNCTION public.claim_paper_generation(
  p_user_id uuid, p_paper_id text, p_section_id text, p_kind text,
  p_fingerprint text, p_request_id uuid, p_regenerate boolean,
  p_model text, p_prompt_version text, p_schema_version text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  existing public.paper_generation_versions%ROWTYPE;
  active public.paper_generation_versions%ROWTYPE;
  next_version integer;
BEGIN
  -- Serialize only this account/section/kind, and only for this short transaction.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_user_id::text || ':' || p_paper_id || ':' || p_section_id || ':' || p_kind, 0));
  IF NOT EXISTS (SELECT 1 FROM public.paper_workspaces WHERE user_id = p_user_id AND id = p_paper_id) THEN
    RETURN jsonb_build_object('status', 'missing');
  END IF;

  SELECT * INTO existing FROM public.paper_generation_versions
    WHERE user_id = p_user_id AND request_id = p_request_id;
  IF FOUND THEN
    IF existing.paper_id <> p_paper_id OR existing.section_id <> p_section_id
        OR existing.kind <> p_kind OR existing.fingerprint <> p_fingerprint THEN
      RETURN jsonb_build_object('status', 'mismatch');
    END IF;
    IF existing.status = 'ready' THEN
      RETURN jsonb_build_object('status', 'ready', 'row', to_jsonb(existing));
    END IF;
    IF existing.status = 'pending' AND existing.lease_expires_at > now() THEN
      RETURN jsonb_build_object('status', 'busy');
    END IF;
    IF existing.status = 'pending' THEN
      UPDATE public.paper_generation_versions SET status = 'interrupted' WHERE id = existing.id;
      RETURN jsonb_build_object('status', 'interrupted');
    END IF;
    RETURN jsonb_build_object('status', existing.status);
  END IF;

  IF NOT p_regenerate THEN
    SELECT * INTO existing FROM public.paper_generation_versions
      WHERE user_id = p_user_id AND paper_id = p_paper_id AND section_id = p_section_id
        AND kind = p_kind AND fingerprint = p_fingerprint AND status = 'ready'
      ORDER BY version DESC LIMIT 1;
    IF FOUND THEN RETURN jsonb_build_object('status', 'ready', 'row', to_jsonb(existing)); END IF;
  END IF;

  SELECT * INTO active FROM public.paper_generation_versions
    WHERE user_id = p_user_id AND paper_id = p_paper_id AND section_id = p_section_id
      AND kind = p_kind AND status = 'pending';
  IF FOUND THEN
    IF active.lease_expires_at > now() THEN RETURN jsonb_build_object('status', 'busy'); END IF;
    UPDATE public.paper_generation_versions SET status = 'interrupted' WHERE id = active.id;
    IF NOT p_regenerate THEN RETURN jsonb_build_object('status', 'interrupted'); END IF;
  END IF;

  -- A lost process might already have incurred provider cost. Do not silently
  -- repeat it on an ordinary reload; require an explicit new-version request.
  IF NOT p_regenerate AND EXISTS (
    SELECT 1 FROM public.paper_generation_versions
    WHERE user_id = p_user_id AND paper_id = p_paper_id AND section_id = p_section_id
      AND kind = p_kind AND fingerprint = p_fingerprint AND status = 'interrupted'
  ) THEN RETURN jsonb_build_object('status', 'interrupted'); END IF;

  SELECT COALESCE(MAX(version), 0) + 1 INTO next_version
    FROM public.paper_generation_versions
    WHERE user_id = p_user_id AND paper_id = p_paper_id AND section_id = p_section_id AND kind = p_kind;
  INSERT INTO public.paper_generation_versions (
    user_id, paper_id, section_id, kind, fingerprint, request_id, version,
    model, prompt_version, schema_version, status
  ) VALUES (
    p_user_id, p_paper_id, p_section_id, p_kind, p_fingerprint, p_request_id, next_version,
    p_model, p_prompt_version, p_schema_version, 'pending'
  ) RETURNING * INTO existing;
  RETURN jsonb_build_object('status', 'claimed', 'artifactId', existing.id, 'leaseToken', existing.lease_token);
END;
$$;

CREATE FUNCTION public.complete_paper_generation(p_user_id uuid, p_id uuid, p_lease_token uuid, p_content jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE saved public.paper_generation_versions%ROWTYPE;
BEGIN
  SELECT * INTO saved FROM public.paper_generation_versions
    WHERE user_id = p_user_id AND id = p_id AND lease_token = p_lease_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Generation was not found'; END IF;
  IF saved.status = 'ready' THEN
    IF saved.content <> p_content THEN RAISE EXCEPTION 'Generation is immutable'; END IF;
    RETURN to_jsonb(saved);
  END IF;
  IF saved.status NOT IN ('pending', 'interrupted') OR p_content IS NULL
      OR jsonb_typeof(p_content) <> 'object' THEN RAISE EXCEPTION 'Generation cannot be completed'; END IF;
  UPDATE public.paper_generation_versions SET status = 'ready', content = p_content, completed_at = now()
    WHERE id = saved.id RETURNING * INTO saved;
  RETURN to_jsonb(saved);
END;
$$;

CREATE FUNCTION public.fail_paper_generation(p_user_id uuid, p_id uuid, p_lease_token uuid)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$
  UPDATE public.paper_generation_versions SET status = 'failed'
    WHERE user_id = p_user_id AND id = p_id AND lease_token = p_lease_token AND status = 'pending';
$$;

REVOKE ALL ON FUNCTION public.claim_paper_generation(uuid,text,text,text,text,uuid,boolean,text,text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_paper_generation(uuid,uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_paper_generation(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_paper_generation(uuid,text,text,text,text,uuid,boolean,text,text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_paper_generation(uuid,uuid,uuid,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_paper_generation(uuid,uuid,uuid) TO service_role;
