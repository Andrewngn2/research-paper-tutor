import assert from "node:assert/strict";
import test from "node:test";
import { isImeComposing } from "../src/lib/ime-enter.ts";

test("a plain Enter is not IME composition", () => {
  assert.equal(isImeComposing({ isComposing: false, keyCode: 13 }), false);
});

test("Enter while the IME is composing is composition", () => {
  assert.equal(isImeComposing({ isComposing: true, keyCode: 229 }), true);
  assert.equal(isImeComposing({ isComposing: true, keyCode: 13 }), true);
});

test("Safari's confirming Enter after compositionend (keyCode 229) is composition", () => {
  assert.equal(isImeComposing({ isComposing: false, keyCode: 229 }), true);
});
