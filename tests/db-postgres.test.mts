/**
 * The db layer on a real PostgreSQL server through postgres.js (T0141), which PGlite tests cannot cover: postgres.js
 * types parameters from the server's description, so JSON handling differs. Runs only when TEST_DATABASE_URL points
 * at a migrated database (CI's database job; locally `TEST_DATABASE_URL=$DATABASE_URL npm test`). Every change is
 * rolled back.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { POSTGRES_JSON_TYPE, asJson, createPostgresDb, type Db } from "../src/lib/db.ts";

const url = process.env.TEST_DATABASE_URL;
const rollback = new Error("rollback");

/** Runs `work` in a transaction that is always rolled back. */
async function inRollback(db: Db, work: (tx: Db) => Promise<void>): Promise<void> {
  await assert.rejects(db.transaction(async (tx) => { await work(tx); throw rollback; }), (error: unknown) => error === rollback);
}

test("JSON text passes through the postgres.js serializer once", () => {
  assert.equal(POSTGRES_JSON_TYPE.serialize('{"a":1}'), '{"a":1}');
  assert.equal(POSTGRES_JSON_TYPE.serialize({ a: 1 }), '{"a":1}');
  assert.equal(POSTGRES_JSON_TYPE.serialize([1, 2]), "[1,2]");
});

test("rpc, jsonb and array parameters on a real server", { skip: url ? false : "TEST_DATABASE_URL is not set" }, async () => {
  const { db, end } = createPostgresDb(url ?? "", { max: 2 });
  try {
    await inRollback(db, async (tx) => {
      const created = await tx.rpc("get_or_create_paper", { p_arxiv_id: "2999.00001" });
      assert.equal(created.error, null);
      assert.match(String(created.data), /^[0-9a-f-]{36}$/);
      const again = await tx.rpc("get_or_create_paper", { p_arxiv_id: "2999.00001" });
      assert.equal(again.data, created.data, "the same paper comes back");

      const version = await tx.rpc("get_or_create_paper_version", {
        p_arxiv_id: "2999.00001", p_version: 1, p_title: "T", p_authors: ["A", "B"], p_abstract: "", p_categories: ["cs.LG"],
        p_license_url: null, p_submitted_at: null, p_metadata: { k: "v" },
      });
      assert.equal(version.error, null);
      const [row] = version.data as Array<{ arxiv_id: string; version: number }>;
      assert.deepEqual([row.arxiv_id, row.version], ["2999.00001", 1]);

      const json = await tx.rows("select $1::jsonb as value, $2::text[] as list", [asJson({ nested: [1, "x"] }), ["a", "b,c"]]);
      assert.deepEqual(json.data, [{ value: { nested: [1, "x"] }, list: ["a", "b,c"] }]);
      const stamp = await tx.rows("select now()::text as now");
      assert.match(String((stamp.data?.[0] as { now: string }).now), /\+00$/, "sessions run in UTC");
    });
  } finally {
    await end();
  }
});
