import assert from "node:assert/strict";
import test from "node:test";
import { SUMMARY_INTEREST_LIMIT, summarizeInterests } from "./giftProfileSummaryModel";

test("shows every interest up to the limit", () => {
  assert.deepEqual(summarizeInterests(["Coffee", "Hiking"]), { visible: ["Coffee", "Hiking"], hidden: 0 });
  assert.deepEqual(summarizeInterests([]), { visible: [], hidden: 0 });
});

test("caps the preview and counts the rest", () => {
  const labels = Array.from({ length: SUMMARY_INTEREST_LIMIT + 3 }, (_, i) => `Interest ${i}`);
  const { visible, hidden } = summarizeInterests(labels);
  assert.equal(visible.length, SUMMARY_INTEREST_LIMIT);
  assert.equal(hidden, 3);
});
