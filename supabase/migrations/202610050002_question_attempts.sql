CREATE TABLE public.question_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id text NOT NULL CHECK (owner_id ~ '^[a-f0-9]{64}$'),
  paper_id text NOT NULL CHECK (length(paper_id) BETWEEN 1 AND 128),
  paper_filename text NOT NULL CHECK (length(paper_filename) BETWEEN 1 AND 255),
  section_id text NOT NULL CHECK (length(section_id) BETWEEN 1 AND 120),
  section_title text NOT NULL CHECK (length(section_title) BETWEEN 1 AND 200),
  section_order integer NOT NULL CHECK (section_order > 0),
  question text NOT NULL CHECK (length(question) BETWEEN 12 AND 800),
  answer text NOT NULL CHECK (length(answer) BETWEEN 1 AND 20000),
  grade jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX question_attempts_owner_created_idx
  ON public.question_attempts (owner_id, created_at DESC);

ALTER TABLE public.question_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.question_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.question_attempts TO service_role;
