-- T0031: learners flag AI-generated items they find wrong or confusing. A flag points at its item by a stable reference
-- and never copies paper text or answers. As with paper_workspaces, browser roles have no direct table access:
-- authenticated server routes verify identity and filter by user_id. The owner reviews rows in the Supabase dashboard.

create table public.content_flags (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  paper_id text not null,
  section_id text not null check (char_length(section_id) between 1 and 120),
  item_kind text not null check (item_kind in ('lesson_term', 'lesson_question', 'checkpoint_question', 'grading_feedback', 'reader_answer')),
  -- lesson_term, lesson_question: paper_generation_versions.id of the lesson (kind 'guide');
  -- checkpoint_question: paper_generation_versions.id of the checkpoint (kind 'questions');
  -- grading_feedback: question_attempts.id; reader_answer: the saved reader-question entry id in paper_workspaces.progress.
  source_id uuid not null,
  -- Position of the item inside its generation version (lesson terms count essential terms first, then extra terms).
  -- Kinds whose source_id already names a single item use 0.
  item_index smallint not null check (item_index between 0 and 19),
  reason text not null check (reason in ('wrong', 'confusing')),
  note text check (note is null or char_length(note) between 1 and 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  -- One editable flag per user per item.
  constraint content_flags_one_per_item unique (user_id, item_kind, source_id, item_index),
  constraint content_flags_single_item_index check (item_kind in ('lesson_term', 'lesson_question', 'checkpoint_question') or item_index = 0),
  -- A flag belongs to one of the account's own saved papers; deleting the paper deletes its flags.
  foreign key (user_id, paper_id) references public.paper_workspaces(user_id, id) on delete cascade
);

create index content_flags_section_idx on public.content_flags (user_id, paper_id, section_id);

alter table public.content_flags enable row level security;
revoke all on public.content_flags from public, anon, authenticated;
grant select, insert, update, delete on public.content_flags to service_role;

comment on table public.content_flags is 'T0031 learner flags on wrong or confusing AI content (reference, reason, optional note; no paper text or answers); server-role access only.';
