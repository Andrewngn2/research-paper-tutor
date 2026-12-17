/**
 * T0137: the database layer (src/lib/db.ts) against real PostgreSQL (PGlite with the app's schema): JSON row shapes,
 * parameters, rpc() semantics, error fields and transactions.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { asJson, DbConfigError, getDb, toParam } from "../src/lib/db.ts";
import { LOCAL_USER_ID, select, testDb } from "./test-db.mts";

test("rows() returns JSON objects in result order, with ISO timestamps", async (t) => {
  const { db, close } = await testDb();
  t.after(close);
  const { data, error } = await db.rows(
    "select x as n, timestamptz '2026-12-17 01:02:03+00' as at, null::text as nothing from generate_series(3, 1, -1) x order by x desc",
  );
  assert.equal(error, null);
  assert.deepEqual(data, [
    { n: 3, at: "2026-12-17T01:02:03+00:00", nothing: null },
    { n: 2, at: "2026-12-17T01:02:03+00:00", nothing: null },
    { n: 1, at: "2026-12-17T01:02:03+00:00", nothing: null },
  ]);
});

test("rows() reads insert ... returning, and parameters cross as text, arrays and JSON", async (t) => {
  const { db, close } = await testDb();
  t.after(close);
  const { data, error } = await db.rows(
    "select $1::text as s, $2::int as i, $3::uuid[] as ids, $4::jsonb as doc, $5::boolean as flag, $6::text as missing",
    ['it\'s "quoted"', 7, [LOCAL_USER_ID, LOCAL_USER_ID], { a: [1, "two"] }, true, undefined],
  );
  assert.equal(error, null);
  assert.deepEqual(data, [{ s: 'it\'s "quoted"', i: 7, ids: [LOCAL_USER_ID, LOCAL_USER_ID], doc: { a: [1, "two"] }, flag: true, missing: null }]);

  const jsonArray = await db.rows("select $1::jsonb as doc", [asJson([1, { two: 2 }])]);
  assert.deepEqual(jsonArray.data, [{ doc: [1, { two: 2 }] }], "asJson sends a JSON array as JSON, not as a PostgreSQL array");

  const inserted = await db.rows("insert into public.app_users (id) values ($1) returning id", ["00000000-0000-4000-8000-000000000002"]);
  assert.deepEqual(inserted.data, [{ id: "00000000-0000-4000-8000-000000000002" }]);
});

test("execute() counts touched rows", async (t) => {
  const { db, pg, close } = await testDb();
  t.after(close);
  await db.execute("insert into public.app_users (id) values ($1), ($2)", ["00000000-0000-4000-8000-000000000002", "00000000-0000-4000-8000-000000000003"]);
  const { data, error } = await db.execute("delete from public.app_users where id <> $1", [LOCAL_USER_ID]);
  assert.equal(error, null);
  assert.deepEqual(data, { count: 2 });
  assert.deepEqual(await select(pg, "select count(*)::int as n from public.app_users"), [{ n: 1 }]);
});

test("rpc() answers scalars, sets and void like the Data API, and passes array and JSON arguments", async (t) => {
  const { db, close } = await testDb();
  t.after(close);
  assert.deepEqual(await db.rpc("verify_database_access"), { data: true, error: null });
  assert.deepEqual(await db.rpc("reserve_ai_usage", { p_user_id: LOCAL_USER_ID, p_account_minute_limit: 5, p_account_day_limit: 60, p_project_minute_limit: 10, p_project_day_limit: 450 }), { data: 0, error: null });

  const paper = await db.rpc("get_or_create_paper", { p_arxiv_id: "2609.00505" });
  assert.equal(paper.error, null);
  const version = await db.rpc("get_or_create_paper_version", {
    p_arxiv_id: "2609.00505", p_version: 1, p_title: "A paper", p_authors: [{ name: "A. Author" }], p_abstract: "abs",
    p_categories: ["cs.LG", "cs.CL"], p_license_url: null, p_submitted_at: "2026-09-01T00:00:00Z", p_metadata: {},
  });
  assert.equal(version.error, null);
  const versionRow = Array.isArray(version.data) ? version.data[0] : version.data;
  assert.equal((versionRow as { title: string }).title, "A paper");

  const versionId = (versionRow as { id: string }).id;
  assert.equal((await db.rpc("add_library_item", { p_user_id: LOCAL_USER_ID, p_paper_version_id: versionId })).error, null);
  const library = await db.rpc("list_library", { p_user_id: LOCAL_USER_ID, p_limit: 10 });
  assert.equal(library.error, null);
  assert.ok(Array.isArray(library.data));
  assert.equal(library.data.length, 1, "a set-returning function answers an array");
});

test("errors carry PostgreSQL's code, message and details; unknown functions and arguments are refused", async (t) => {
  const { db, close } = await testDb();
  t.after(close);
  const duplicate = await db.rows("insert into public.app_users (id) values ($1) returning id", [LOCAL_USER_ID]);
  assert.equal(duplicate.data, null);
  assert.equal(duplicate.error?.code, "23505");
  assert.match(duplicate.error?.details ?? "", /already exists/);

  const invalid = await db.rpc("reserve_ai_usage", { p_user_id: LOCAL_USER_ID, p_account_minute_limit: 0, p_account_day_limit: 1, p_project_minute_limit: 1, p_project_day_limit: 1 });
  assert.equal(invalid.error?.code, "22023");
  assert.equal((await db.rpc("no_such_function")).error?.code, "PGRST202");
  assert.equal((await db.rpc("verify_database_access", { p_extra: 1 })).error?.code, "PGRST202");
  assert.equal((await db.rpc("drop table x; --")).error?.code, "PGRST202");
});

test("transaction() commits on success, rolls back on failure, and nests as a savepoint", async (t) => {
  const { db, pg, close } = await testDb();
  t.after(close);
  const ids = ["00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b", "00000000-0000-4000-8000-00000000000c"];
  await db.transaction(async (tx) => {
    await tx.execute("insert into public.app_users (id) values ($1)", [ids[0]]);
    await assert.rejects(tx.transaction(async (inner) => {
      await inner.execute("insert into public.app_users (id) values ($1)", [ids[1]]);
      throw new Error("inner fails");
    }));
  });
  await assert.rejects(db.transaction(async (tx) => {
    await tx.execute("insert into public.app_users (id) values ($1)", [ids[2]]);
    throw new Error("outer fails");
  }));
  const rows = await select<{ id: string }>(pg, "select id from public.app_users order by id");
  assert.deepEqual(rows.map((row) => row.id), [LOCAL_USER_ID, ids[0]]);
});

test("parameters and configuration", () => {
  assert.equal(toParam(['a"b', "c\\d", null]), '{"a\\"b","c\\\\d",NULL}');
  assert.equal(toParam(new Date("2026-12-17T00:00:00Z")), "2026-12-17T00:00:00.000Z");
  assert.equal(toParam({ k: 1 }), '{"k":1}');
  assert.equal(toParam(undefined), null);
  assert.throws(() => getDb({}), DbConfigError);
});
