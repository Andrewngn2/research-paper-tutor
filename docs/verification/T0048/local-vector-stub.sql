-- T0048 local-only addition to docs/verification/T0042/local-stubs.sql, for a throwaway local PostgreSQL only.
-- Never run this on a Supabase project: the extensions schema and its grants already exist there.
-- The stub `vector` extension itself (docs/verification/T0048/stub-vector/) is installed through
-- extension_control_path; it is NOT pgvector (see docs/verification/T0048.md, "What the stub cannot verify").
create schema if not exists extensions;
grant usage on schema extensions to anon, authenticated, service_role;
