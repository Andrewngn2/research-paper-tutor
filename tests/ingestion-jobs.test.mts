import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import {
  INGESTION_RUN_PATH, INGESTION_SIGNATURE_HEADER, IngestionStepError, MAX_LEASE_SECONDS,
  MIN_LEASE_SECONDS, MIN_STEP_BUDGET_MS, claimIngestionStep, completeIngestionStep, enqueueIngestionJob, failIngestionStep,
  getIngestionJobForUser, ingestionJobFromRow, ingestionRunUrl, isConfiguredSecret, kickIngestionJob, leaseSecondsFor,
  INGESTION_SIGNATURE_MAX_AGE_MS, listDueIngestionJobs, parseRunRequest, runSteps, signIngestionRun, verifyCronAuthorization, verifyIngestionRunSignature,
  type StepHandlers,
} from "../src/lib/ingestion/jobs.ts";
import { INGESTION_STEP_HANDLERS } from "../src/lib/ingestion/steps.ts";
import type { IngestionStep } from "../src/lib/research/contracts.ts";

const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const userB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const paperId = "11111111-1111-4111-8111-111111111111";
const jobId = "55555555-5555-4555-8555-555555555555";
const otherJobId = "66666666-6666-4666-8666-666666666666";
const secret = "s".repeat(32);
const pipelineKey = "2401.12345|v2|doc-v1|chunk-v1|gemini-embedding-001-768";

type Recorded = { path: string; body: Record<string, unknown> };
type Responder = (request: Recorded) => Response;

function fakeClient(respond: Responder) {
  const requests: Recorded[] = [];
  const client = createClient("https://database.example", "server-test-key", {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const text = request.body ? await request.text() : "";
      const recorded = { path: new URL(request.url).pathname.replace("/rest/v1/rpc/", ""), body: text ? JSON.parse(text) : {} };
      requests.push(recorded);
      return respond(recorded);
    } },
  });
  return { client, requests };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const unexpected: Responder = ({ path }) => json({ message: `unexpected request ${path}` }, 500);

type JobRow = Record<string, unknown> & { id: string; status: string; step: string; attempts: number; lease_token: string | null };
const jobRow = (overrides: Partial<JobRow> = {}): JobRow => ({
  id: jobId, paper_id: paperId, paper_version_id: null, requested_version: 2, pipeline_key: pipelineKey,
  status: "queued", step: "resolve", attempts: 0, max_attempts: 5, lease_token: null, lease_expires_at: null,
  next_attempt_at: "2026-11-17T12:00:00.123456+00:00", last_error_code: null, progress: {},
  created_at: "2026-11-17T12:00:00.123456+00:00", updated_at: "2026-11-17T12:00:00.123456+00:00", ...overrides,
});

/**
 * An in-memory stand-in for the job functions, enough to drive the step loop: claim takes the lease when the job is
 * active and unleased and its step is offered; complete and fail require the current token. The SQL itself is
 * verified on a database (docs/verification/T0043.md).
 */
function fakeJobDatabase(initial: Partial<JobRow> = {}) {
  const state = { job: jobRow(initial) };
  const responder: Responder = ({ path, body }) => {
    const job = state.job;
    if (path === "claim_ingestion_step") {
      const steps = body["p_steps"];
      const claimable = (job.status === "queued" || job.status === "running") && job.lease_token === null
        && Array.isArray(steps) && steps.includes(job.step);
      if (!claimable) return json([]);
      state.job = { ...job, status: "running", lease_token: String(body["p_token"]), attempts: job.attempts + 1, lease_expires_at: "2026-11-17T12:05:00+00:00" };
      return json([state.job]);
    }
    if (path === "complete_ingestion_step") {
      if (job.status !== "running" || job.lease_token !== body["p_token"]) return json([]);
      const next = body["p_next_step"];
      state.job = {
        ...job, status: next === null ? "succeeded" : "queued", step: typeof next === "string" ? next : job.step, attempts: 0,
        lease_token: null, lease_expires_at: null, progress: { ...(job.progress as object), ...(body["p_progress"] as object) },
      };
      return json([state.job]);
    }
    if (path === "fail_ingestion_step") {
      if (job.status !== "running" || job.lease_token !== body["p_token"]) return json([]);
      const outcome = body["p_outcome"];
      const status = outcome === "defer" || (outcome === "retry" && job.attempts < 5) ? "queued" : outcome === "failed" ? "failed" : "dead";
      state.job = { ...job, status, lease_token: null, lease_expires_at: null, last_error_code: String(body["p_error_code"]) };
      return json([state.job]);
    }
    return unexpected({ path, body });
  };
  return { state, ...fakeClient(responder) };
}

/** A clock that advances only when a test says so. */
function manualClock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => { now += ms; } };
}

const PIPELINE: IngestionStep[] = ["resolve", "download_pdf", "store"];
/** Handlers that walk the three-step test pipeline in order, recording each run. */
function pipelineHandlers(ran: string[], onRun: (step: IngestionStep) => void = () => {}): StepHandlers {
  const handlers: StepHandlers = {};
  PIPELINE.forEach((step, index) => {
    handlers[step] = async ({ job, leaseToken }) => {
      ran.push(`${step}:${job.attempts}:${leaseToken.length}`);
      onRun(step);
      return { nextStep: PIPELINE[index + 1] ?? null, progress: index === 2 ? { pdfStored: true } : {} };
    };
  });
  return handlers;
}

// -- Store functions -------------------------------------------------------------------------------------------

test("enqueue validates its input before any request and maps the converged job", async () => {
  const { client, requests } = fakeClient(({ path, body }) => {
    assert.equal(path, "enqueue_ingestion_job");
    assert.deepEqual(body, {
      p_user_id: userA, p_paper_id: paperId, p_pipeline_key: pipelineKey, p_requested_version: null, p_paper_version_id: null, p_first_step: "resolve",
    });
    return json([{ job_id: jobId, status: "queued", step: "resolve", created: false }]);
  });
  assert.deepEqual(await enqueueIngestionJob(client, { userId: userA, paperId, pipelineKey }), { jobId, status: "queued", step: "resolve", created: false });
  for (const bad of [{ userId: "x" }, { pipelineKey: "has space" }, { pipelineKey: "" }, { firstStep: "fetch" }, { requestedVersion: 0 }, { extra: 1 }]) {
    await assert.rejects(enqueueIngestionJob(client, { userId: userA, paperId, pipelineKey, ...bad }), JSON.stringify(bad));
  }
  assert.equal(requests.length, 1);
});

test("job rows: the lease token is dropped, and unknown statuses, steps or progress keys are rejected", () => {
  const job = ingestionJobFromRow(jobRow({ status: "running", lease_token: "77777777-7777-4777-8777-777777777777", progress: { pages: 3 } }));
  assert.equal(job.status, "running");
  assert.deepEqual(job.progress, { pages: 3 });
  assert.equal(Object.values(job).includes("77777777-7777-4777-8777-777777777777"), false);
  assert.throws(() => ingestionJobFromRow(jobRow({ status: "paused" })));
  assert.throws(() => ingestionJobFromRow(jobRow({ step: "fetch" })));
  assert.throws(() => ingestionJobFromRow(jobRow({ progress: { secretNote: "x" } })));
});

test("claim sends the token, bounded lease and offered steps; an empty step list makes no request", async () => {
  const token = "77777777-7777-4777-8777-777777777777";
  const { client, requests } = fakeClient(({ body }) => json([jobRow({ status: "running", attempts: 1, lease_token: String(body["p_token"]) })]));
  const job = await claimIngestionStep(client, jobId, token, 120, ["resolve", "store"]);
  assert.equal(job?.attempts, 1);
  assert.deepEqual(requests[0], { path: "claim_ingestion_step", body: { p_job_id: jobId, p_token: token, p_lease_seconds: 120, p_steps: ["resolve", "store"] } });
  assert.equal(await claimIngestionStep(client, jobId, token, 120, []), null);
  assert.equal(await claimIngestionStep(client, "not-a-uuid", token, 120, ["resolve"]), null);
  await assert.rejects(claimIngestionStep(client, jobId, token, MAX_LEASE_SECONDS + 1, ["resolve"]));
  assert.equal(requests.length, 1);
});

test("lease length is the remaining budget plus 30 s, within the database's bounds", () => {
  assert.equal(leaseSecondsFor(240_000), 270);
  assert.equal(leaseSecondsFor(0), MIN_LEASE_SECONDS);
  assert.equal(leaseSecondsFor(10_000_000), MAX_LEASE_SECONDS);
});

test("complete and fail return null for a stale token and validate what they write", async () => {
  const { client, requests } = fakeClient(() => json([]));
  const token = "77777777-7777-4777-8777-777777777777";
  assert.equal(await completeIngestionStep(client, jobId, token, { nextStep: "store", progress: { pages: 2 } }), null);
  assert.equal(await failIngestionStep(client, jobId, token, { outcome: "retry", code: "ARXIV_UNAVAILABLE", retryAt: "2026-11-17T13:00:00Z" }), null);
  assert.deepEqual(requests.map((request) => request.body), [
    { p_job_id: jobId, p_token: token, p_next_step: "store", p_progress: { pages: 2 }, p_paper_version_id: null },
    { p_job_id: jobId, p_token: token, p_outcome: "retry", p_error_code: "ARXIV_UNAVAILABLE", p_retry_at: "2026-11-17T13:00:00Z" },
  ]);
  await assert.rejects(completeIngestionStep(client, jobId, token, { nextStep: "store", progress: { pages: -1 } }));
  await assert.rejects(failIngestionStep(client, jobId, token, { outcome: "retry", code: "lower_case" }));
  await assert.rejects(failIngestionStep(client, jobId, token, { outcome: "retry", code: "X".repeat(65) }));
  assert.equal(requests.length, 2);
});

test("a user sees a job only when attached to it", async () => {
  const requestsByUser = new Map([[userA, new Set([jobId])]]);
  const { client, requests } = fakeClient(({ path, body }) => {
    assert.equal(path, "get_ingestion_job_for_user");
    const attached = requestsByUser.get(String(body["p_user_id"]))?.has(String(body["p_job_id"])) ?? false;
    return json(attached ? [jobRow()] : []);
  });
  assert.equal((await getIngestionJobForUser(client, userA, jobId))?.id, jobId);
  assert.equal(await getIngestionJobForUser(client, userB, jobId), null);
  assert.equal(await getIngestionJobForUser(client, userA, otherJobId), null);
  assert.equal(await getIngestionJobForUser(client, userA, "not-a-uuid"), null);
  assert.equal(await getIngestionJobForUser(client, "not-a-uuid", jobId), null);
  assert.equal(requests.length, 3);
});

test("a returned row for a different job is never handed to the caller", async () => {
  const { client } = fakeClient(() => json([jobRow({ id: otherJobId })]));
  assert.equal(await getIngestionJobForUser(client, userA, jobId), null);
});

test("due jobs are listed with their stale-lease flag", async () => {
  const { client, requests } = fakeClient(() => json([{ job_id: jobId, step: "store", attempts: 2, stale_lease: true }]));
  assert.deepEqual(await listDueIngestionJobs(client, 100), [{ jobId, step: "store", attempts: 2, staleLease: true }]);
  assert.deepEqual(requests[0].body, { p_limit: 100 });
  await assert.rejects(listDueIngestionJobs(client, 101));
});

// -- Step loop -------------------------------------------------------------------------------------------------

test("runSteps runs each step under its own fresh lease until the pipeline succeeds", async () => {
  const db = fakeJobDatabase();
  const clock = manualClock();
  const ran: string[] = [];
  const result = await runSteps(db.client, jobId, pipelineHandlers(ran, () => clock.advance(5_000)), { deadline: clock.now() + 300_000, now: clock.now });

  assert.equal(result.outcome, "succeeded");
  assert.equal(result.stepsCompleted, 3);
  assert.deepEqual(ran, ["resolve:1:36", "download_pdf:1:36", "store:1:36"]);
  assert.equal(db.state.job.status, "succeeded");
  assert.deepEqual(db.state.job.progress, { pdfStored: true });
  const tokens = db.requests.filter((request) => request.path === "claim_ingestion_step").map((request) => request.body["p_token"]);
  assert.equal(new Set(tokens).size, 3, "every claim uses a new fencing token");
  assert.deepEqual(db.requests.filter((request) => request.path === "claim_ingestion_step").map((request) => request.body["p_lease_seconds"]), [330, 325, 320]);
});

test("runSteps hands off when no more than 60 s of budget remains", async () => {
  const db = fakeJobDatabase();
  const clock = manualClock();
  const ran: string[] = [];
  // The first step uses most of the budget, so the loop must stop before claiming the second.
  const result = await runSteps(db.client, jobId, pipelineHandlers(ran, () => clock.advance(240_000)), { deadline: clock.now() + 300_000, now: clock.now });
  assert.equal(result.outcome, "handoff");
  assert.equal(result.stepsCompleted, 1);
  assert.equal(db.state.job.status, "queued");
  assert.equal(db.state.job.step, "download_pdf");
  assert.equal(db.state.job.lease_token, null, "no lease is held across the hand-off");

  const short = await runSteps(db.client, jobId, pipelineHandlers(ran), { deadline: clock.now() + MIN_STEP_BUDGET_MS, now: clock.now });
  assert.deepEqual([short.outcome, short.stepsCompleted], ["handoff", 0]);
  assert.equal(ran.length, 1);
});

test("a resumed run continues from the stored step", async () => {
  const db = fakeJobDatabase({ step: "store" });
  const ran: string[] = [];
  const result = await runSteps(db.client, jobId, pipelineHandlers(ran), { deadline: Date.now() + 300_000 });
  assert.deepEqual([result.outcome, ran], ["succeeded", ["store:1:36"]]);
});

test("a step whose lease was taken over cannot complete, and the run stops", async () => {
  const db = fakeJobDatabase();
  const ran: string[] = [];
  const handlers = pipelineHandlers(ran, () => {
    // Simulates the lease expiring mid-step and another worker re-claiming it.
    db.state.job = { ...db.state.job, lease_token: "88888888-8888-4888-8888-888888888888", attempts: db.state.job.attempts + 1 };
  });
  const result = await runSteps(db.client, jobId, handlers, { deadline: Date.now() + 300_000 });
  assert.equal(result.outcome, "lease_lost");
  assert.equal(result.stepsCompleted, 0);
  assert.equal(db.state.job.step, "resolve", "the stale worker's result was not applied");
  assert.equal(db.state.job.lease_token, "88888888-8888-4888-8888-888888888888");
  assert.equal(db.requests.filter((request) => request.path === "claim_ingestion_step").length, 1);
});

test("an idle job (leased elsewhere, final, or no handler for its step) makes one claim and stops", async () => {
  for (const initial of [{ status: "running", lease_token: "88888888-8888-4888-8888-888888888888" }, { status: "succeeded" }, { step: "embed" }]) {
    const db = fakeJobDatabase(initial);
    const result = await runSteps(db.client, jobId, pipelineHandlers([]), { deadline: Date.now() + 300_000 });
    assert.deepEqual([result.outcome, result.stepsCompleted], ["idle", 0], JSON.stringify(initial));
    assert.equal(db.requests.length, 1);
  }
});

test("the shipped registry offers every Phase 1 step through publish, so a job at build_html is not claimed (T0048)", async () => {
  const shipped = ["resolve", "download_pdf", "download_html", "store", "build_pdf", "chunk", "embed", "validate", "publish"];
  assert.deepEqual(Object.keys(INGESTION_STEP_HANDLERS), shipped);
  const db = fakeJobDatabase({ step: "build_html" });
  const result = await runSteps(db.client, jobId, INGESTION_STEP_HANDLERS, { deadline: Date.now() + 300_000 });
  assert.equal(result.outcome, "idle");
  assert.deepEqual(db.requests.map((request) => [request.path, request.body["p_steps"]]), [["claim_ingestion_step", shipped]]);
  assert.equal(db.state.job.attempts, 0);
});

test("a deferred step is recorded with the defer outcome and its retry time (F039)", async () => {
  const db = fakeJobDatabase();
  const retryAt = new Date(Date.now() + 60_000).toISOString();
  const result = await runSteps(db.client, jobId, {
    resolve: async () => { throw new IngestionStepError({ outcome: "defer", code: "EMBEDDING_QUOTA_WAIT", retryAt }); },
  }, { deadline: Date.now() + 300_000 });
  assert.equal(result.outcome, "defer");
  const failed = db.requests.find((request) => request.path === "fail_ingestion_step");
  assert.deepEqual([failed?.body["p_outcome"], failed?.body["p_error_code"], failed?.body["p_retry_at"]], ["defer", "EMBEDDING_QUOTA_WAIT", retryAt]);
});

test("step failures are recorded with the outcome the step chose", async () => {
  const cases: { error: unknown; expected: { outcome: string; code: string; status: string } }[] = [
    { error: new IngestionStepError({ outcome: "failed", code: "NOT_FOUND" }), expected: { outcome: "failed", code: "NOT_FOUND", status: "failed" } },
    { error: new IngestionStepError({ outcome: "dead", code: "PDF_UNPARSEABLE" }), expected: { outcome: "dead", code: "PDF_UNPARSEABLE", status: "dead" } },
    { error: new TypeError("boom"), expected: { outcome: "retry", code: "STEP_ERROR", status: "queued" } },
  ];
  for (const { error, expected } of cases) {
    const db = fakeJobDatabase();
    const result = await runSteps(db.client, jobId, { resolve: async () => { throw error; } }, { deadline: Date.now() + 300_000 });
    assert.equal(result.outcome, expected.outcome);
    assert.equal(db.state.job.status, expected.status);
    assert.equal(db.state.job.last_error_code, expected.code);
    const failCall = db.requests.find((request) => request.path === "fail_ingestion_step");
    assert.equal(failCall?.body["p_outcome"], expected.outcome);
  }
});

test("a retry on the last attempt reports the job dead", async () => {
  const db = fakeJobDatabase({ attempts: 4 });
  const result = await runSteps(db.client, jobId, { resolve: async () => { throw new Error("transient"); } }, { deadline: Date.now() + 300_000 });
  assert.equal(result.outcome, "dead");
  assert.equal(result.job?.status, "dead");
});

test("a malformed step result is a bug: the job goes dead with INVALID_STEP_RESULT", async () => {
  const db = fakeJobDatabase();
  const handlers: StepHandlers = { resolve: async () => ({ nextStep: "fetch" as IngestionStep }) };
  const result = await runSteps(db.client, jobId, handlers, { deadline: Date.now() + 300_000 });
  assert.equal(result.outcome, "dead");
  assert.equal(db.state.job.last_error_code, "INVALID_STEP_RESULT");
});

test("a duplicate run of the same job after success is harmless", async () => {
  const db = fakeJobDatabase();
  const ran: string[] = [];
  const handlers = pipelineHandlers(ran);
  await runSteps(db.client, jobId, handlers, { deadline: Date.now() + 300_000 });
  const again = await runSteps(db.client, jobId, handlers, { deadline: Date.now() + 300_000 });
  assert.equal(again.outcome, "idle");
  assert.equal(ran.length, 3);
});

// -- Signed hand-off and cron authorization --------------------------------------------------------------------

test("run signatures: only the right secret, job and a fresh time verify, compared in constant time (T0119, F145)", () => {
  const at = 1_765_000_000_000;
  const signature = signIngestionRun(jobId, secret, at);
  assert.equal(signature, `${at}.${createHmac("sha256", secret).update(`${jobId}.${at}`).digest("hex")}`);
  assert.equal(verifyIngestionRunSignature(jobId, signature, secret, at), true);
  assert.equal(verifyIngestionRunSignature(jobId, signature, secret, at + INGESTION_SIGNATURE_MAX_AGE_MS), true);
  assert.equal(verifyIngestionRunSignature(otherJobId, signature, secret, at), false);
  assert.equal(verifyIngestionRunSignature(jobId, signIngestionRun(jobId, "t".repeat(32), at), secret, at), false);
  const [stamp, mac] = signature.split(".");
  const flipped = `${stamp}.${mac.slice(0, -1)}${mac.endsWith("0") ? "1" : "0"}`;
  for (const bad of [null, "", flipped, signature.toUpperCase(), `${stamp}.${mac.slice(0, 62)}`, `${signature}00`, `${stamp}.${"z".repeat(64)}`, mac, `${at + 1}.${mac}`, `x.${mac}`]) {
    assert.equal(verifyIngestionRunSignature(jobId, bad, secret, at), false, String(bad));
  }
  assert.equal(verifyIngestionRunSignature("not-a-uuid", signature, secret, at), false);
});

test("a captured run signature stops working after a few minutes (T0119, F145)", () => {
  const at = 1_765_000_000_000;
  const signature = signIngestionRun(jobId, secret, at);
  assert.equal(verifyIngestionRunSignature(jobId, signature, secret, at + INGESTION_SIGNATURE_MAX_AGE_MS + 1), false, "too old");
  assert.equal(verifyIngestionRunSignature(jobId, signature, secret, at - 60_001), false, "more than a minute in the future");
  assert.equal(verifyIngestionRunSignature(jobId, signature, secret, at - 30_000), true, "small clock skew is allowed");
  // The old format, an HMAC of the job id alone, is no longer accepted.
  assert.equal(verifyIngestionRunSignature(jobId, createHmac("sha256", secret).update(jobId).digest("hex"), secret, at), false);
});

test("an unset or short secret fails closed", () => {
  for (const unset of [undefined, "", " ".repeat(40), "short-secret"]) {
    assert.equal(isConfiguredSecret(unset), false);
    assert.throws(() => signIngestionRun(jobId, unset));
    assert.equal(verifyIngestionRunSignature(jobId, `${Date.now()}.${createHmac("sha256", unset ?? "").update(`${jobId}.${Date.now()}`).digest("hex")}`, unset), false);
    assert.equal(verifyCronAuthorization(`Bearer ${unset ?? ""}`, unset), false);
  }
});

test("cron authorization requires the exact bearer secret", () => {
  assert.equal(verifyCronAuthorization(`Bearer ${secret}`, secret), true);
  for (const bad of [null, "", secret, `bearer ${secret}`, `Bearer ${secret} `, `Bearer ${secret}x`, "Bearer "]) {
    assert.equal(verifyCronAuthorization(bad, secret), false, String(bad));
  }
});

test("the hand-off target comes only from Vercel system variables", () => {
  assert.equal(ingestionRunUrl({ VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "hugrpt.com", VERCEL_URL: "app-abc.vercel.app" }), `https://hugrpt.com${INGESTION_RUN_PATH}`);
  assert.equal(ingestionRunUrl({ VERCEL_ENV: "preview", VERCEL_PROJECT_PRODUCTION_URL: "hugrpt.com", VERCEL_URL: "app-git-x.vercel.app" }), `https://app-git-x.vercel.app${INGESTION_RUN_PATH}`);
  assert.equal(ingestionRunUrl({ VERCEL_ENV: "preview", VERCEL_URL: "evil.example/path?x" }), null);
  assert.equal(ingestionRunUrl({ NODE_ENV: "development", PORT: "3100" }), `http://localhost:3100${INGESTION_RUN_PATH}`);
  assert.equal(ingestionRunUrl({ NODE_ENV: "development", PORT: "abc" }), `http://localhost:3000${INGESTION_RUN_PATH}`);
  assert.equal(ingestionRunUrl({ NODE_ENV: "production" }), null);
});

test("a kick sends one signed POST and reports the outcome without throwing", async () => {
  const env = { VERCEL_ENV: "preview", VERCEL_URL: "app-git-x.vercel.app", INGESTION_HMAC_SECRET: secret, VERCEL_AUTOMATION_BYPASS_SECRET: "bypass-value" };
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  let status = 202;
  const fakeFetch: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response("{}", { status });
  };
  assert.equal(await kickIngestionJob(jobId, { env, fetch: fakeFetch }), "kicked");
  const headers = new Headers(calls[0].init?.headers);
  assert.equal(calls[0].url, `https://app-git-x.vercel.app${INGESTION_RUN_PATH}`);
  assert.equal(calls[0].init?.method, "POST");
  assert.equal(calls[0].init?.redirect, "error");
  assert.equal(calls[0].init?.body, JSON.stringify({ jobId }));
  // The kick signs with its own clock reading, so check that the header verifies rather than matching a second signature.
  assert.equal(verifyIngestionRunSignature(jobId, headers.get(INGESTION_SIGNATURE_HEADER), secret), true);
  assert.equal(headers.get("x-vercel-protection-bypass"), "bypass-value");

  status = 401;
  assert.equal(await kickIngestionJob(jobId, { env, fetch: fakeFetch }), "rejected");
  assert.equal(await kickIngestionJob(jobId, { env, fetch: async () => { throw new TypeError("network"); } }), "unreachable");
  assert.equal(await kickIngestionJob(jobId, { env: { ...env, INGESTION_HMAC_SECRET: "" }, fetch: fakeFetch }), "not_configured");
  assert.equal(await kickIngestionJob(jobId, { env: { INGESTION_HMAC_SECRET: secret }, fetch: fakeFetch }), "not_configured");
  assert.equal(calls.length, 2);
});

test("the run body must be exactly { jobId: <uuid> } and small", () => {
  assert.equal(parseRunRequest(JSON.stringify({ jobId })), jobId);
  for (const bad of ["", "not json", "null", JSON.stringify({ jobId: "x" }), JSON.stringify({ jobId, extra: 1 }), JSON.stringify({ jobId, pad: "x".repeat(300) })]) {
    assert.equal(parseRunRequest(bad), null, bad.slice(0, 40));
  }
});
