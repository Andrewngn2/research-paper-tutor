"""Squash supabase/migrations/*.sql into db/migrations/0001_baseline.sql for plain PostgreSQL.

Removes only Supabase-specific statements and prints every removed statement for review.
"""
import os, re, sys

root = sys.argv[1]
src_dir = os.path.join(root, "supabase/migrations")
out_path = os.path.join(root, "db/migrations/0001_baseline.sql")
removed = []

ROLE = r"\b(anon|authenticated|service_role)\b"
LINE_RULES = [
    ("role grant/revoke", re.compile(r"^\s*(grant|revoke)\b[^\n]*" + ROLE + r"[^\n]*;\s*$", re.I | re.M)),
    ("row level security", re.compile(r"^\s*alter table [^\n]* enable row level security;\s*$", re.I | re.M)),
    ("pg_cron extension", re.compile(r"^\s*create extension if not exists pg_cron;\s*$", re.I | re.M)),
]
BLOCK_RULES = [
    ("storage bucket", re.compile(r"^insert into storage\.buckets\b.*?;\s*$", re.I | re.M | re.S)),
    ("storage policy", re.compile(r"^create policy \w+ on storage\.objects\b.*?;\s*$", re.I | re.M | re.S)),
    ("pg_cron job", re.compile(r"^select cron\.schedule\(.*?\);\s*$", re.I | re.M | re.S)),
]

def strip(name, text):
    for label, rule in LINE_RULES + BLOCK_RULES:
        def repl(m):
            removed.append((name, label, m.group(0).strip()))
            return ""
        text = rule.sub(repl, text)
    n = len(re.findall(r"references auth\.users\(id\)", text, re.I))
    if n:
        removed.append((name, "auth.users -> public.app_users", f"{n} foreign key(s)"))
    text = re.sub(r"references auth\.users\(id\)", "references public.app_users(id)", text, flags=re.I)
    # Collapse the blank runs left behind.
    text = re.sub(r"\n{3,}", "\n\n", text).strip() + "\n"
    return text

PREAMBLE = """-- HUGRPT baseline schema for plain PostgreSQL 16+ with pgvector (T0136).
--
-- Squashed, in order, from the 23 files that were in supabase/migrations/ (see git history before T0138b).
-- Only Supabase-specific statements were removed: role grants and revokes for anon/authenticated/service_role,
-- row level security switches, Storage buckets and policies, and the pg_cron retention job. Every reference to
-- auth.users now points at public.app_users. Tables, indexes, constraints, triggers and SQL functions are unchanged.
-- Each section below starts with the name of the migration it came from.

create schema if not exists extensions;

-- The people who use this install. A local install has exactly one, seeded here; there is no sign-in.
create table public.app_users (
  id uuid primary key,
  created_at timestamptz not null default now()
);
comment on table public.app_users is 'T0136 local accounts; replaces Supabase auth.users. A local install has one row.';
insert into public.app_users (id) values ('00000000-0000-4000-8000-000000000001');
"""

parts = [PREAMBLE]
for name in sorted(f for f in os.listdir(src_dir) if f.endswith(".sql")):
    body = strip(name, open(os.path.join(src_dir, name)).read())
    parts.append(f"\n-- ==== {name} ====\n\n{body}")

os.makedirs(os.path.dirname(out_path), exist_ok=True)
open(out_path, "w").write("".join(parts))
for name, label, stmt in removed:
    print(f"[{name}] {label}: {stmt[:150].replace(chr(10), ' ')}")
print(f"\nremoved {len(removed)} statements; wrote {out_path}")
