import assert from "node:assert/strict";
import test from "node:test";
import {
  committedAwinActivationCount,
  finalizeChunkedAwinImport,
} from "./chunkedImportFinalization";

test("prepares every chunk before the atomic activation and cleans up afterward", async () => {
  const calls: string[] = [];
  const prepared = [500, 500, 0];
  const cleaned = [1_000, 0];

  const result = await finalizeChunkedAwinImport({
    async prepareChunk() {
      calls.push("prepare");
      return prepared.shift() ?? 0;
    },
    async activate() {
      calls.push("activate");
      return 1_000;
    },
    async cleanupPreparedChunk() {
      calls.push("cleanup-staging");
      return cleaned.shift() ?? 0;
    },
    async cleanupInactiveSnapshots() {
      calls.push("cleanup-inactive");
    },
  });

  assert.deepEqual(result, { activatedProducts: 1_000, cleanupWarnings: [] });
  assert.deepEqual(calls, [
    "prepare",
    "prepare",
    "prepare",
    "activate",
    "cleanup-staging",
    "cleanup-staging",
    "cleanup-inactive",
  ]);
});

test("retries a transient atomic activation without repeating preparation", async () => {
  let preparationCalls = 0;
  let activationCalls = 0;
  const waits: number[] = [];

  const result = await finalizeChunkedAwinImport({
    async prepareChunk() {
      preparationCalls += 1;
      return 0;
    },
    async activate() {
      activationCalls += 1;
      if (activationCalls < 3) throw new Error("statement timeout");
      return 181;
    },
    async cleanupPreparedChunk() { return 0; },
    async cleanupInactiveSnapshots() {},
    isRetryableActivationError: (error) =>
      error instanceof Error && /statement timeout/.test(error.message),
    async waitBeforeActivationRetry(attempt) { waits.push(attempt); },
  });

  assert.equal(preparationCalls, 1);
  assert.equal(activationCalls, 3);
  assert.deepEqual(waits, [1, 2]);
  assert.equal(result.activatedProducts, 181);
});

test("reports cleanup failures as warnings after successful activation", async () => {
  const result = await finalizeChunkedAwinImport({
    async prepareChunk() { return 0; },
    async activate() { return 763; },
    async cleanupPreparedChunk() { throw new Error("cleanup timeout"); },
    async cleanupInactiveSnapshots() { throw new Error("historical cleanup timeout"); },
  });

  assert.equal(result.activatedProducts, 763);
  assert.deepEqual(result.cleanupWarnings, [
    { stage: "staging", message: "cleanup timeout" },
    { stage: "inactive_snapshots", message: "historical cleanup timeout" },
  ]);
});

test("reconciles an activation committed before the client receives an RPC error", () => {
  assert.equal(committedAwinActivationCount({
    status: "completed",
    catalog_active: true,
    valid_count: 181,
  }), 181);
  assert.equal(committedAwinActivationCount({
    status: "preparing",
    catalog_active: false,
    valid_count: 181,
  }), null);
  assert.equal(committedAwinActivationCount({
    status: "completed",
    catalog_active: true,
    valid_count: 0,
  }), null);
});

test("does not activate when a preparation chunk fails", async () => {
  let activationAttempts = 0;

  await assert.rejects(
    finalizeChunkedAwinImport({
      async prepareChunk() {
        throw new Error("database timeout");
      },
      async activate() {
        activationAttempts += 1;
        return 1;
      },
      async cleanupPreparedChunk() {
        return 0;
      },
      async cleanupInactiveSnapshots() {},
    }),
    /database timeout/,
  );

  assert.equal(activationAttempts, 0);
});

test("rejects malformed database row counts before activation or cleanup", async () => {
  let activationAttempts = 0;

  await assert.rejects(
    finalizeChunkedAwinImport({
      async prepareChunk() {
        return -1;
      },
      async activate() {
        activationAttempts += 1;
        return 1;
      },
      async cleanupPreparedChunk() {
        return 0;
      },
      async cleanupInactiveSnapshots() {},
    }),
    /preparation returned an invalid product count/,
  );

  assert.equal(activationAttempts, 0);
});
