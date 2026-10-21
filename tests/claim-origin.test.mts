import assert from "node:assert/strict";
import test from "node:test";
import { isSameOriginClaim, isSameOriginRequest } from "../src/lib/claim-origin.ts";

test("claim permits only the exact application origin", () => {
  const requestUrl = "https://research.example/api/attempts/claim";
  assert.equal(isSameOriginClaim("https://research.example", requestUrl, "research.example"), true);
  assert.equal(isSameOriginClaim("https://other.research.example", requestUrl, "research.example"), false);
  assert.equal(isSameOriginClaim("https://research.example.evil", requestUrl, "research.example"), false);
  assert.equal(isSameOriginClaim("http://research.example", requestUrl, "research.example"), false);
  assert.equal(isSameOriginClaim("null", requestUrl, "research.example"), false);
  assert.equal(isSameOriginClaim(null, requestUrl, "research.example"), false);
  assert.equal(isSameOriginClaim("http://127.0.0.1:39702", "http://localhost:39702/api/attempts/claim", "127.0.0.1:39702"), true);
});

test("attempt deletion requires the exact application origin", () => {
  const requestUrl = "https://research.example/api/attempts/5f89cc68-504e-4bf0-a1e7-822f77280c5d";
  assert.equal(isSameOriginRequest("https://research.example", requestUrl, "research.example"), true);
  assert.equal(isSameOriginRequest("https://research.example.attacker.test", requestUrl, "research.example"), false);
  assert.equal(isSameOriginRequest("https://other.research.example", requestUrl, "research.example"), false);
  assert.equal(isSameOriginRequest(null, requestUrl, "research.example"), false);
});
