import type {
  ImportCleanupWarning,
  ImportFinalizationResult,
} from "./types";

export type ChunkedImportFinalizationActions = {
  prepareChunk(): Promise<number>;
  activate(): Promise<number>;
  cleanupPreparedChunk(): Promise<number>;
  cleanupInactiveSnapshots(): Promise<void>;
  isRetryableActivationError?(error: unknown): boolean;
  waitBeforeActivationRetry?(attempt: number): Promise<void>;
};

const MAX_ACTIVATION_ATTEMPTS = 3;

export function committedAwinActivationCount(value: unknown): number | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  const count = Number(row.valid_count);
  return row.status === "completed" &&
    row.catalog_active === true &&
    Number.isInteger(count) &&
    count > 0
    ? count
    : null;
}

function assertCount(value: number, operation: string, { allowZero }: { allowZero: boolean }) {
  if (!Number.isInteger(value) || value < 0 || (!allowZero && value === 0)) {
    throw new Error(`${operation} returned an invalid product count.`);
  }
}

/**
 * Prepares a replacement snapshot in independently committed chunks, then
 * performs the catalog-pointer swap only after every row is durable.
 */
export async function finalizeChunkedAwinImport(
  actions: ChunkedImportFinalizationActions,
): Promise<ImportFinalizationResult> {
  while (true) {
    const prepared = await actions.prepareChunk();
    assertCount(prepared, "Import preparation", { allowZero: true });
    if (prepared === 0) break;
  }

  let activatedProducts = 0;
  for (let attempt = 1; attempt <= MAX_ACTIVATION_ATTEMPTS; attempt += 1) {
    try {
      activatedProducts = await actions.activate();
      break;
    } catch (error) {
      if (
        attempt === MAX_ACTIVATION_ATTEMPTS ||
        !actions.isRetryableActivationError?.(error)
      ) {
        throw error;
      }
      await actions.waitBeforeActivationRetry?.(attempt);
    }
  }
  assertCount(activatedProducts, "Import activation", { allowZero: false });

  const cleanupWarnings: ImportCleanupWarning[] = [];
  try {
    while (true) {
      const cleaned = await actions.cleanupPreparedChunk();
      assertCount(cleaned, "Import staging cleanup", { allowZero: true });
      if (cleaned === 0) break;
    }
  } catch (error) {
    cleanupWarnings.push({
      stage: "staging",
      message: error instanceof Error ? error.message : "Staging cleanup failed",
    });
  }

  try {
    await actions.cleanupInactiveSnapshots();
  } catch (error) {
    cleanupWarnings.push({
      stage: "inactive_snapshots",
      message:
        error instanceof Error ? error.message : "Inactive snapshot cleanup failed",
    });
  }
  return { activatedProducts, cleanupWarnings };
}
