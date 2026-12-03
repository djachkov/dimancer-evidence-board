import { test } from "node:test";
import assert from "node:assert/strict";
import { UNREVEALED_SELECTOR, hasClass, joinRuns, seesHidden, visibleHTML, withClass } from "../scripts/hidden-text.mjs";

test("withClass adds and removes one class, keeping the others", () => {
  assert.equal(withClass("mb-secret", "revealed", true), "mb-secret revealed");
  assert.equal(withClass("mb-secret revealed", "revealed", true), "mb-secret revealed");
  assert.equal(withClass("mb-secret  revealed extra", "revealed", false), "mb-secret extra");
  assert.equal(withClass("", "mb-secret", true), "mb-secret");
  assert.equal(withClass(undefined, "x", false), "");
});

test("hasClass matches whole class names only", () => {
  assert.ok(hasClass("mb-secret revealed", "revealed"));
  assert.ok(!hasClass("mb-secret-ish", "mb-secret"));
  assert.ok(!hasClass(undefined, "mb-secret"));
});

test("joinRuns reads hidden text the same however it's split into nodes", () => {
  const whole = joinRuns([["a", "The butler "], ["b", "did it"]]);
  const split = joinRuns([["a", "The "], ["a", "butler "], ["b", "did"], ["b", " it"]]);
  assert.equal(split, whole);
  assert.notEqual(joinRuns([["a", "The butler"]]), joinRuns([["a", "The maid"]]));
  assert.notEqual(joinRuns([["a", "x"]]), joinRuns([["b", "x"]]));
});

test("only a GM sees hidden text", () => {
  assert.ok(seesHidden({ isGM: true }));
  assert.ok(!seesHidden({ isGM: false }));
  assert.ok(!seesHidden(null));
});

test("visibleHTML leaves a GM's text and text without secrets untouched", () => {
  const html = '<p>Seen</p><section class="secret" id="secret-1"><p>Hidden</p></section>';
  assert.equal(visibleHTML(html, { isGM: true }), html);
  assert.equal(visibleHTML("<p>Plain</p>", { isGM: false }), "<p>Plain</p>");
  assert.equal(visibleHTML(null, { isGM: true }), "");
});

test("the unrevealed selector covers hidden blocks and words, not revealed ones", () => {
  assert.match(UNREVEALED_SELECTOR, /section\.secret:not\(\.revealed\)/);
  assert.match(UNREVEALED_SELECTOR, /span\.mb-secret:not\(\.revealed\)/);
});
