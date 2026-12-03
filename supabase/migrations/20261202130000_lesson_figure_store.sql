-- T0129: a paper's arXiv figures are fetched once and reused by every later lesson, for any section and any user.
-- Lessons used to download the arXiv HTML (up to 10 MB) and each figure image again through the shared arXiv gate,
-- which spaces requests at least 3 s apart across all users. Only public arXiv content is kept here, keyed by the
-- versioned arXiv id; nothing belongs to a user. Server-role access only, like every other table.

create table public.lesson_figure_papers (
  versioned_id text primary key check (versioned_id ~ '^[0-9A-Za-z./-]{1,64}v[0-9]{1,4}$'),
  -- The figures extracted from the paper's arXiv HTML (lesson-figures.ts ArxivFigure[]), possibly empty.
  figures jsonb not null check (jsonb_typeof(figures) = 'array' and octet_length(figures::text) <= 1048576),
  created_at timestamptz not null default now()
);

create table public.lesson_figure_images (
  versioned_id text not null references public.lesson_figure_papers(versioned_id) on delete cascade,
  figure_id text not null check (char_length(figure_id) between 1 and 200),
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg', 'image/webp')),
  -- Base64 of the image, as the lesson request sends it. At most 3 MiB decoded (MAX_IMAGE_BYTES).
  base64 text not null check (char_length(base64) <= 4194304),
  byte_length integer not null check (byte_length between 1 and 3145728),
  created_at timestamptz not null default now(),
  primary key (versioned_id, figure_id)
);

alter table public.lesson_figure_papers enable row level security;
alter table public.lesson_figure_images enable row level security;
revoke all on public.lesson_figure_papers from public, anon, authenticated;
revoke all on public.lesson_figure_images from public, anon, authenticated;
grant select, insert on public.lesson_figure_papers to service_role;
grant select, insert on public.lesson_figure_images to service_role;

comment on table public.lesson_figure_papers is 'T0129 figures extracted from a paper''s arXiv HTML, shared by every lesson of that paper version; server-role access only.';
comment on table public.lesson_figure_images is 'T0129 downloaded arXiv figure images (base64), so later lessons make no arXiv request; server-role access only.';
