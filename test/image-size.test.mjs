import test from "node:test";
import assert from "node:assert/strict";
import { clampPercent, imagePercent, withImagePercent } from "../scripts/image-size.mjs";

test("a picture's width in percent is read from its style, and set without touching the rest", () => {
  assert.equal(imagePercent("float: left; width: 40%"), 40);
  assert.equal(imagePercent("max-width: 40%"), null);
  assert.equal(imagePercent("width: 200px"), null);
  assert.equal(imagePercent("width: 0%"), null);
  assert.equal(imagePercent(null), null);
  assert.equal(withImagePercent("float: left; width: 200px; max-width: 90%", 33.4), "float: left; max-width: 90%; width: 33%");
  assert.equal(withImagePercent("width: 40%", null), "");
  assert.equal(clampPercent(1), 5);
  assert.equal(clampPercent(140), 100);
});
