import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { legacyOwnerIdFromCapability } from "../src/lib/legacy-attempt-owner.ts";

test("a matching legacy capability identifies its existing browser-profile rows", () => {
  const capability = "a".repeat(64);
  const existingOwnerId = createHash("sha256").update(capability).digest("hex");
  assert.equal(legacyOwnerIdFromCapability(capability), existingOwnerId);
  assert.notEqual(legacyOwnerIdFromCapability("b".repeat(64)), existingOwnerId);
});

test("missing or malformed legacy capabilities cannot identify rows", () => {
  assert.equal(legacyOwnerIdFromCapability(undefined), null);
  assert.equal(legacyOwnerIdFromCapability("A".repeat(64)), null);
  assert.equal(legacyOwnerIdFromCapability("a".repeat(63)), null);
  assert.equal(legacyOwnerIdFromCapability("a".repeat(64) + "x"), null);
});
