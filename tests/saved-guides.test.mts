import assert from "node:assert/strict";
import test from "node:test";

import { MAX_SAVED_GUIDE_IDS, SavedGuidesQuerySchema, savedGuidesUrls } from "../src/lib/saved-guides.ts";

const paperId = "a".repeat(64);
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("one request carries up to 50 guide ids, deduplicated (T0126)", () => {
  const ids = Array.from({ length: 25 }, (_, n) => id(n));
  const urls = savedGuidesUrls(paperId, [...ids, ids[0]]);
  assert.equal(urls.length, 1);
  const query = new URL(urls[0], "https://example.test").searchParams;
  assert.equal(new URL(urls[0], "https://example.test").pathname, "/api/guides/previews");
  assert.equal(query.get("paperId"), paperId);
  assert.deepEqual(query.get("ids")?.split(","), ids);

  const many = Array.from({ length: MAX_SAVED_GUIDE_IDS + 1 }, (_, n) => id(n));
  assert.deepEqual(savedGuidesUrls(paperId, many).map((url) => new URL(url, "https://example.test").searchParams.get("ids")?.split(",").length), [50, 1]);
  assert.deepEqual(savedGuidesUrls(paperId, []), []);
});

test("the server accepts 1 to 50 distinct guide ids for one saved paper", () => {
  const parsed = SavedGuidesQuerySchema.safeParse({ paperId, ids: `${id(1)},${id(2)},${id(1)}` });
  assert.equal(parsed.success, true);
  assert.deepEqual(parsed.data?.ids, [id(1), id(2)]);
  assert.equal(SavedGuidesQuerySchema.safeParse({ paperId, ids: "" }).success, false);
  assert.equal(SavedGuidesQuerySchema.safeParse({ paperId, ids: "not-a-uuid" }).success, false);
  assert.equal(SavedGuidesQuerySchema.safeParse({ paperId: "short", ids: id(1) }).success, false);
  assert.equal(SavedGuidesQuerySchema.safeParse({ paperId, ids: Array.from({ length: 51 }, (_, n) => id(n)).join(",") }).success, false);
  assert.equal(SavedGuidesQuerySchema.safeParse({ paperId, ids: id(1), extra: "1" }).success, false);
});
