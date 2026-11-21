-- T0047 down script: removes everything 20261118130000_chunk_sets.sql creates, in dependency order. Run only on a
-- disposable database unless the owner approves a production rollback. It deletes every chunk set, chunk and
-- provenance row; document builds (T0046) and everything before them are kept. Run it before T0046's down script. A
-- production rollback normally means flag off and keep the data (plan §9.6).

drop function if exists public.insert_chunk_set(uuid, text, jsonb, jsonb);

drop table if exists public.chunk_elements;
drop table if exists public.chunks;
drop table if exists public.chunk_sets;

drop function if exists public.chunk_rows_guard();
drop function if exists public.chunk_sets_guard();
drop function if exists public.chunk_set_provenance_problems(uuid);
drop function if exists public.utf16_slice(text, integer, integer);
drop function if exists public.utf16_length(text);
