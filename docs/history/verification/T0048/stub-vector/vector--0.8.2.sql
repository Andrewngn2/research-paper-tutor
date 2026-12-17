-- STUB of pgvector for a throwaway local PostgreSQL only. See vector.control.
create type @extschema@.vector;
create function @extschema@.vector_in(cstring, oid, integer) returns @extschema@.vector
  language internal immutable strict parallel safe as 'textin';
create function @extschema@.vector_out(@extschema@.vector) returns cstring
  language internal immutable strict parallel safe as 'textout';
create function @extschema@.vector_typmod_in(cstring[]) returns integer
  language internal immutable strict parallel safe as 'varchartypmodin';
create function @extschema@.vector_typmod_out(integer) returns cstring
  language internal immutable strict parallel safe as 'varchartypmodout';
create type @extschema@.vector (
  input = @extschema@.vector_in, output = @extschema@.vector_out,
  typmod_in = @extschema@.vector_typmod_in, typmod_out = @extschema@.vector_typmod_out,
  internallength = variable, storage = extended, category = 'U'
);
-- The number of elements of a '[x,y,...]' literal; raises on anything else (pgvector's input is stricter).
create function @extschema@.vector_dims(v @extschema@.vector) returns integer
  language plpgsql immutable strict parallel safe set search_path = '' as $$
declare
  t text := v::text;
  parts text[];
  p text;
begin
  if t !~ '^\[[^][]*\]$' then raise exception 'malformed vector literal' using errcode = '22P02'; end if;
  parts := string_to_array(substr(t, 2, length(t) - 2), ',');
  if cardinality(parts) is null or cardinality(parts) = 0 then raise exception 'vector must have at least 1 dimension' using errcode = '22P02'; end if;
  foreach p in array parts loop
    if trim(p) !~ '^[-+]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][-+]?[0-9]+)?$' then raise exception 'invalid vector element "%"', p using errcode = '22P02'; end if;
  end loop;
  return cardinality(parts);
end $$;
-- Length coercion for vector(n): varchartypmodin stores n + 4 (VARHDRSZ).
create function @extschema@.vector(v @extschema@.vector, typmod integer, explicit boolean) returns @extschema@.vector
  language plpgsql immutable strict parallel safe set search_path = '' as $$
begin
  if typmod >= 0 and @extschema@.vector_dims(v) <> typmod - 4 then
    raise exception 'expected % dimensions, not %', typmod - 4, @extschema@.vector_dims(v) using errcode = '22000';
  end if;
  return v;
end $$;
create cast (@extschema@.vector as @extschema@.vector) with function @extschema@.vector(@extschema@.vector, integer, boolean) as implicit;
