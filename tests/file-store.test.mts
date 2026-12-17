/** T0139: files on the local disk (src/lib/file-store.ts), in a temporary folder. */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkFileKey, createFileStore, dataDir, FileExistsError, FileKeyError, FileTooLargeError } from "../src/lib/file-store.ts";

function withStore(run: (store: ReturnType<typeof createFileStore>, root: string) => Promise<void>) {
  return async () => {
    const root = mkdtempSync(join(tmpdir(), "t0139-"));
    try {
      await run(createFileStore(root), root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
}

const bytes = (text: string) => new TextEncoder().encode(text);

test("put, get, exists and remove round-trip under the root", withStore(async (store, root) => {
  const key = "paper-sources/sha256/ab/ab12.pdf";
  assert.equal(await store.exists(key), false);
  assert.equal(await store.get(key), null);
  await store.put(key, bytes("%PDF-1.7"));
  assert.equal(await store.exists(key), true);
  assert.deepEqual(await store.get(key), bytes("%PDF-1.7"));
  assert.deepEqual(readdirSync(join(root, "paper-sources/sha256/ab")), ["ab12.pdf"], "no temporary file is left behind");
  await store.remove([key, "paper-sources/missing.pdf"]);
  assert.equal(await store.exists(key), false);
}));

test("an existing key is not overwritten unless asked", withStore(async (store) => {
  const key = "paper-originals/u/p/original.pdf";
  await store.put(key, bytes("one"));
  await assert.rejects(store.put(key, bytes("two")), FileExistsError);
  assert.deepEqual(await store.get(key), bytes("one"));
  await store.put(key, bytes("three"), { overwrite: true });
  assert.deepEqual(await store.get(key), bytes("three"));
}));

test("content over the limit is refused before anything is written", withStore(async (store) => {
  await assert.rejects(store.put("area/big.pdf", bytes("12345"), { maxBytes: 4 }), FileTooLargeError);
  assert.equal(await store.exists("area/big.pdf"), false);
}));

test("keys cannot escape the root or name hidden files", withStore(async (store) => {
  for (const key of ["../x", "a/../../x", "/etc/passwd", "a//b", "a/.hidden", "single", "a\\b/c", "", "a/b/"]) {
    assert.throws(() => checkFileKey(key), FileKeyError, key);
    await assert.rejects(store.get(key), FileKeyError);
  }
  assert.deepEqual(checkFileKey("paper-sources/sha256/ab/file.html"), ["paper-sources", "sha256", "ab", "file.html"]);
}));

test("the data folder comes from DATA_DIR, else ./data", () => {
  assert.equal(dataDir({ DATA_DIR: "/tmp/hugrpt-data" }), "/tmp/hugrpt-data");
  assert.equal(dataDir({}), join(process.cwd(), "data"));
});
