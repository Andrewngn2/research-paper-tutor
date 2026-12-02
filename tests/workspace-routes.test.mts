import assert from "node:assert/strict";
import { test } from "node:test";
import { paperHref, unitHref, workspaceView } from "../src/lib/workspace-routes.ts";

test("workspaceView parses the unit route", () => {
  assert.deepEqual(workspaceView("/dashboard/papers/abc/units/merged-2-3"), { name: "unit", paperId: "abc", sectionId: "merged-2-3", part: null });
  assert.deepEqual(workspaceView("/dashboard/papers/abc/units/s1", new URLSearchParams("part=lesson")), { name: "unit", paperId: "abc", sectionId: "s1", part: "lesson" });
  assert.deepEqual(workspaceView("/dashboard/papers/abc/units/s1", new URLSearchParams("part=check")), { name: "unit", paperId: "abc", sectionId: "s1", part: "check" });
  assert.deepEqual(workspaceView("/dashboard/papers/abc/units/s1", new URLSearchParams("part=test")), { name: "unit", paperId: "abc", sectionId: "s1", part: "test" });
});

test("an absent or unknown part is null", () => {
  assert.deepEqual(workspaceView("/dashboard/papers/abc/units/s1", new URLSearchParams("part=other")), { name: "unit", paperId: "abc", sectionId: "s1", part: null });
  assert.deepEqual(workspaceView("/dashboard/papers/abc/units/s1", new URLSearchParams("question=q")), { name: "unit", paperId: "abc", sectionId: "s1", part: null });
});

test("the paper route is still the paper view", () => {
  assert.deepEqual(workspaceView("/dashboard/papers/abc"), { name: "paper", paperId: "abc" });
  assert.deepEqual(workspaceView("/dashboard/papers/abc/summary"), { name: "summary", paperId: "abc" });
  assert.deepEqual(workspaceView("/dashboard/papers"), { name: "library" });
});

test("unitHref encodes ids and combines part and question", () => {
  assert.equal(unitHref("p 1", "s/1"), "/dashboard/papers/p%201/units/s%2F1");
  assert.equal(unitHref("p", "s", { part: "check" }), `${paperHref("p")}/units/s?part=check`);
  assert.equal(unitHref("p", "s", { part: "lesson" }), `${paperHref("p")}/units/s?part=lesson`);
  assert.equal(unitHref("p", "s", { part: "test" }), `${paperHref("p")}/units/s?part=test`);
  assert.equal(unitHref("p", "s", { question: "q&1" }), "/dashboard/papers/p/units/s?question=q%261");
  assert.equal(unitHref("p", "s", { part: "check", question: "q" }), "/dashboard/papers/p/units/s?part=check&question=q");
  assert.deepEqual(workspaceView("/dashboard/papers/p%201/units/s%2F1"), { name: "unit", paperId: "p 1", sectionId: "s/1", part: null });
});

test("a unit view names its part in the URL (T0118, F133)", async () => {
  const { partForView, unitHref, workspaceView } = await import("../src/lib/workspace-routes.ts");
  assert.equal(partForView("guide"), "lesson");
  assert.equal(partForView("questions"), "check");
  // The part written for a view reads back as the same view after a reload.
  for (const view of ["guide", "questions"] as const) {
    const href = unitHref("p1", "s1", { part: partForView(view) });
    const [pathname, search] = href.split("?");
    const route = workspaceView(pathname, new URLSearchParams(search));
    assert.equal(route.name === "unit" && route.part, partForView(view));
  }
});
