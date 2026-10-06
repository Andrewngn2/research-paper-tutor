import assert from "node:assert/strict";
import test from "node:test";
import { getSupabaseConfig, SupabaseNotConfiguredError } from "../src/lib/supabase-config.ts";

test("Supabase configuration requires both server environment values", () => {
  assert.throws(() => getSupabaseConfig({}), SupabaseNotConfiguredError);
  assert.throws(
    () => getSupabaseConfig({ SUPABASE_URL: "https://project.supabase.co" }),
    SupabaseNotConfiguredError,
  );
  assert.throws(
    () => getSupabaseConfig({ SUPABASE_SECRET_KEY: "server-secret" }),
    SupabaseNotConfiguredError,
  );
});

test("Supabase configuration trims values without exposing them in errors", () => {
  assert.deepEqual(
    getSupabaseConfig({
      SUPABASE_URL: " https://project.supabase.co ",
      SUPABASE_SECRET_KEY: " server-secret ",
    }),
    { url: "https://project.supabase.co", secretKey: "server-secret" },
  );

  try {
    getSupabaseConfig({});
    assert.fail("Expected missing configuration to throw");
  } catch (error: unknown) {
    assert.ok(error instanceof SupabaseNotConfiguredError);
    assert.equal(error.message.includes("server-secret"), false);
  }
});
