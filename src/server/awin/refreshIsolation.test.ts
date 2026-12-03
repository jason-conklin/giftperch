import assert from "node:assert/strict";
import test from "node:test";
import { runIsolatedAwinRefreshes } from "./refreshIsolation";

test("catalog refresh isolates merchant failures and continues in order", async () => {
  const visited: string[] = [];
  const results = await runIsolatedAwinRefreshes({
    advertisers: ["healthy-a", "broken", "healthy-b"],
    refresh: async (advertiser) => {
      visited.push(advertiser);
      if (advertiser === "broken") throw new Error("feed unavailable");
      return { advertiser, status: "succeeded" as const };
    },
  });

  assert.deepEqual(visited, ["healthy-a", "broken", "healthy-b"]);
  assert.deepEqual(results.map((result) => result.status), [
    "succeeded", "failed", "succeeded",
  ]);
});

test("catalog refresh preserves successful warning outcomes without treating them as failures", async () => {
  const results = await runIsolatedAwinRefreshes({
    advertisers: ["cleanup-warning", "healthy"],
    refresh: async (advertiser) => advertiser === "cleanup-warning"
      ? { advertiser, status: "succeeded_with_warnings" as const, diagnostic: "cleanup retryable" }
      : { advertiser, status: "succeeded" as const },
  });

  assert.deepEqual(results.map((result) => result.status), [
    "succeeded_with_warnings", "succeeded",
  ]);
});
