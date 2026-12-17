/** T0021 (ported to PostgreSQL in T0137): attempt deletion is always limited to the verified owner. */
import assert from "node:assert/strict";
import test from "node:test";
import { deleteOwnedAttempts } from "../src/lib/attempt-deletion.ts";
import { LOCAL_USER_ID, select, seedUser, testDb } from "./test-db.mts";

const other = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

async function seedAttempt(pg: Parameters<typeof select>[0], owner: string): Promise<string> {
  const [row] = await select<{ id: string }>(pg,
    `insert into public.question_attempts (owner_user_id, paper_id, paper_filename, section_id, section_title, section_order, question, answer, grade)
     values ($1, 'paper', 'paper.pdf', 's1', 'Intro', 1, 'What is the main claim of the paper?', 'An answer.', '{}'::jsonb) returning id`, [owner]);
  return row.id;
}

test("one attempt, then all of an owner's attempts, are deleted; another owner's stay", async (t) => {
  const { db, pg, close } = await testDb();
  t.after(close);
  await seedUser(pg, other);
  const first = await seedAttempt(pg, LOCAL_USER_ID);
  await seedAttempt(pg, LOCAL_USER_ID);
  const theirs = await seedAttempt(pg, other);

  assert.equal(await deleteOwnedAttempts(db, LOCAL_USER_ID, first), 1);
  assert.equal(await deleteOwnedAttempts(db, LOCAL_USER_ID, theirs), 0, "someone else's attempt id deletes nothing");
  assert.equal(await deleteOwnedAttempts(db, LOCAL_USER_ID), 1);
  assert.deepEqual(await select(pg, "select id from public.question_attempts"), [{ id: theirs }]);
});

test("database failure does not become a successful deletion", async (t) => {
  const { db, close } = await testDb();
  await close();
  t.after(() => {});
  await assert.rejects(deleteOwnedAttempts(db, LOCAL_USER_ID));
});
