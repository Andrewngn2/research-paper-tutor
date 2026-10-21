-- Preserve existing browser-profile rows until their capability holder explicitly claims them.
ALTER TABLE public.question_attempts
  ALTER COLUMN owner_id DROP NOT NULL,
  ADD COLUMN owner_user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD CONSTRAINT question_attempts_exactly_one_owner
    CHECK ((owner_id IS NOT NULL) <> (owner_user_id IS NOT NULL));

CREATE INDEX question_attempts_user_created_idx
  ON public.question_attempts (owner_user_id, created_at DESC)
  WHERE owner_user_id IS NOT NULL;

-- The app keeps its service-role-only boundary. Direct anon/authenticated Data API access stays denied.
ALTER TABLE public.question_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.question_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.question_attempts TO service_role;
