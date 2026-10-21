import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { deleteOwnedAttempts } from "../src/lib/attempt-deletion.ts";

const ownerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const attemptId = "11111111-1111-4111-8111-111111111111";

test("individual and all-attempt deletions constrain privileged requests to the verified owner", async () => {
  const requests: Request[] = [];
  const client = createClient("https://database.example", "server-test-key", {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      requests.push(request);
      return new Response(null, { status: 204, headers: { "content-range": "*/1" } });
    } },
  });

  assert.equal(await deleteOwnedAttempts(client, ownerId, attemptId), 1);
  assert.equal(await deleteOwnedAttempts(client, ownerId), 1);
  assert.equal(requests.length, 2);
  for (const request of requests) {
    const url = new URL(request.url);
    assert.equal(request.method, "DELETE");
    assert.equal(url.pathname, "/rest/v1/question_attempts");
    assert.equal(url.searchParams.get("owner_user_id"), `eq.${ownerId}`);
    assert.match(request.headers.get("prefer") ?? "", /count=exact/);
  }
  assert.equal(new URL(requests[0].url).searchParams.get("id"), `eq.${attemptId}`);
  assert.equal(new URL(requests[1].url).searchParams.has("id"), false);
});

test("database failure does not become a successful deletion", async () => {
  const client = createClient("https://database.example", "server-test-key", {
    auth: { persistSession: false },
    global: { fetch: async () => new Response(JSON.stringify({ message: "database unavailable" }), { status: 503, headers: { "content-type": "application/json" } }) },
  });
  await assert.rejects(deleteOwnedAttempts(client, ownerId, attemptId));
});
