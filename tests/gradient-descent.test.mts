import assert from "node:assert/strict";
import { it } from "node:test";
import { lossAt, lossGradient, traceDescent } from "../src/lib/gradient-descent.ts";

it("has zero loss and gradient at the minimum", () => {
  assert.equal(lossAt({ x: 0, z: 0 }), 0);
  assert.deepEqual(lossGradient({ x: 0, z: 0 }), { x: 0, z: 0 });
});

it("uses the derivative of the rendered loss function", () => {
  const epsilon = 1e-5;
  for (const point of [{ x: 4.8, z: 2.9 }, { x: -4.6, z: 2.4 }, { x: 1.8, z: -3.4 }]) {
    const gradient = lossGradient(point);
    const dx = (lossAt({ ...point, x: point.x + epsilon }) - lossAt({ ...point, x: point.x - epsilon })) / (2 * epsilon);
    const dz = (lossAt({ ...point, z: point.z + epsilon }) - lossAt({ ...point, z: point.z - epsilon })) / (2 * epsilon);
    assert.ok(Math.abs(gradient.x - dx) < 1e-8);
    assert.ok(Math.abs(gradient.z - dz) < 1e-8);
  }
});

it("each displayed trajectory decreases loss and approaches the minimum", () => {
  for (const start of [{ x: 4.8, z: 2.9 }, { x: -4.6, z: 2.4 }, { x: 1.8, z: -3.4 }]) {
    const path = traceDescent(start);
    for (let index = 1; index < path.length; index++) {
      assert.ok(lossAt(path[index]) <= lossAt(path[index - 1]));
    }
    assert.ok(lossAt(path[path.length - 1]) < 0.0001);
    assert.deepEqual(start, path[0]);
    assert.notEqual(start, path[0]);
  }
});
