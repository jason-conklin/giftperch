import assert from "node:assert/strict";
import { appendFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { runAwinProductImport } from "./importer";
import type { AwinAdvertiserConfig } from "./advertisers";
import {
  createAndValidateAwinLegacySnapshot,
  downloadAndValidateAwinSnapshot,
  getAwinSnapshotNormalizer,
  readValidatedSnapshotRecords,
  snapshotMetadataPath,
  validateAwinSnapshot,
} from "./snapshot";
import {
  AWIN_PROVIDER,
  type AffiliateProduct,
  type AffiliateProductImportRepository,
  type AwinImportContext,
} from "./types";

const context: AwinImportContext = {
  provider: AWIN_PROVIDER,
  publisherId: "2673864",
  advertiserId: "89509",
  locale: "en_US",
};

function validRecord(id: string) {
  return {
    id,
    title: `Product ${id}`,
    description: "Synthetic product",
    price: "31.99 USD",
    availability: "in_stock",
    image_link: `https://images.example.test/${id}.jpg`,
    link: `https://merchant.example.test/${id}`,
    aw_deep_link: `https://www.awin1.com/cread.php?product=${id}`,
    meta: { advertiser_id: 89509, advertiser_name: "Piscifun" },
  };
}

function responseFor(records: unknown[], suffix = "\n") {
  const body = records.map((record) => JSON.stringify(record)).join("\n") + suffix;
  return new Response(body, {
    status: 200,
    headers: { "content-type": "application/x-ndjson" },
  });
}

async function withTempDirectory(
  callback: (directory: string) => Promise<void>,
) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "giftperch-awin-test-"));
  try {
    await callback(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function createSnapshot(directory: string, records = [validRecord("1")]) {
  const snapshotPath = path.join(directory, "feed.jsonl");
  const metadata = await downloadAndValidateAwinSnapshot({
    context,
    apiToken: "test-token",
    outputPath: snapshotPath,
    fetchImpl: async () => responseFor(records),
    now: new Date("2026-10-16T12:00:00.000Z"),
  });
  return { snapshotPath, metadata };
}

test("validated snapshots import through the existing staged importer", async () => {
  await withTempDirectory(async (directory) => {
    const { snapshotPath } = await createSnapshot(directory, [
      validRecord("1"),
      validRecord("2"),
    ]);
    const metadata = await validateAwinSnapshot({
      snapshotPath,
      expectedContext: context,
      now: new Date("2026-10-16T13:00:00.000Z"),
    });
    const staged: AffiliateProduct[] = [];
    let finalized = false;
    const repository: AffiliateProductImportRepository = {
      async beginImport(_context, minimumValidProducts) {
        assert.equal(minimumValidProducts, 2);
        return "snapshot-import";
      },
      async stageProducts(_importId, products) {
        staged.push(...products);
      },
      async finalizeImport() {
        finalized = true;
        return { activatedProducts: staged.length, cleanupWarnings: [] };
      },
      async failImport() {
        assert.fail("successful snapshot import must not fail");
      },
    };

    const result = await runAwinProductImport({
      context,
      records: readValidatedSnapshotRecords(snapshotPath, metadata),
      repository,
      minimumValidProducts: 2,
    });
    assert.equal(result.activatedProducts, 2);
    assert.equal(staged.length, 2);
    assert.equal(finalized, true);
  });
});

test("Legacy gzip snapshots validate and import through the existing staged importer", async () => {
  await withTempDirectory(async (directory) => {
    const sourcePath = path.join(directory, "source.csv.gz");
    const snapshotPath = path.join(directory, "giftlab.csv.gz");
    const headers = [
      "aw_deep_link", "product_name", "aw_product_id", "merchant_image_url",
      "description", "merchant_category", "search_price", "merchant_name",
      "merchant_id", "aw_image_url", "currency", "merchant_deep_link",
      "in_stock", "is_for_sale", "stock_status", "data_feed_id",
    ];
    const values = [
      "https://www.awin1.com/cread.php?awinmid=95201", "Custom Photo Mug",
      "giftlab-1", "https://images.example.test/mug.jpg", "A photo mug", "Gifts",
      "19.95", "Giftlab", "95201", "https://images.example.test/mug.jpg", "USD",
      "https://giftlab.example.test/mug", "1", "1", "instock",
      "105668",
    ];
    await writeFile(sourcePath, gzipSync(`${headers.join(",")}\n${values.map((value) => `\"${value}\"`).join(",")}\n`));
    const giftlabContext = { ...context, advertiserId: "95201" };
    const metadata = await createAndValidateAwinLegacySnapshot({
      context: giftlabContext,
      sourcePath,
      outputPath: snapshotPath,
      workspace: path.join(directory, "workspace"),
      now: new Date("2026-10-24T12:00:00.000Z"),
    });
    assert.equal(metadata.format, "legacy-csv-gzip");
    assert.equal(metadata.legacyFeedId, "105668");
    assert.equal(metadata.inspection.validProducts, 1);
    const validated = await validateAwinSnapshot({
      snapshotPath,
      expectedContext: giftlabContext,
      workspace: path.join(directory, "workspace"),
      now: new Date("2026-10-24T13:00:00.000Z"),
    });
    const staged: AffiliateProduct[] = [];
    const repository: AffiliateProductImportRepository = {
      async beginImport() { return "legacy-import"; },
      async stageProducts(_importId, products) { staged.push(...products); },
      async finalizeImport() {
        return { activatedProducts: staged.length, cleanupWarnings: [] };
      },
      async failImport() { assert.fail("valid Legacy snapshot should not fail"); },
    };
    const result = await runAwinProductImport({
      context: giftlabContext,
      records: readValidatedSnapshotRecords(snapshotPath, validated),
      repository,
      normalizeProduct: getAwinSnapshotNormalizer(validated),
      advertiserRegistry: [
        {
          key: "giftlab-test",
          advertiserId: "95201",
          displayName: "Giftlab",
          locale: "en_US",
          importEnabled: true,
          recommendationEnabled: false,
          matchingPolicy: "giftlab-personalized",
          importSafeguards: { minimumValidProducts: 1 },
        } satisfies AwinAdvertiserConfig,
      ],
    });
    assert.equal(result.activatedProducts, 1);
    assert.equal(staged[0]?.externalProductId, "giftlab-1");
  });
});

test("Legacy snapshot validation rejects missing or mismatched feed identity metadata", async () => {
  await withTempDirectory(async (directory) => {
    const sourcePath = path.join(directory, "source.csv.gz");
    const snapshotPath = path.join(directory, "giftlab.csv.gz");
    const headers = [
      "aw_deep_link", "product_name", "aw_product_id", "merchant_image_url",
      "description", "merchant_category", "search_price", "merchant_name",
      "merchant_id", "aw_image_url", "currency", "merchant_deep_link",
      "in_stock", "is_for_sale", "stock_status", "data_feed_id",
    ];
    const values = [
      "https://www.awin1.com/cread.php?awinmid=95201", "Custom Photo Mug",
      "giftlab-1", "https://images.example.test/mug.jpg", "A photo mug", "Gifts",
      "19.95", "Giftlab", "95201", "https://images.example.test/mug.jpg", "USD",
      "https://giftlab.example.test/mug", "1", "1", "instock", "105668",
    ];
    await writeFile(sourcePath, gzipSync(`${headers.join(",")}\n${values.map((value) => `\"${value}\"`).join(",")}\n`));
    const giftlabContext = { ...context, advertiserId: "95201" };
    await createAndValidateAwinLegacySnapshot({
      context: giftlabContext,
      sourcePath,
      outputPath: snapshotPath,
      workspace: path.join(directory, "workspace"),
      now: new Date("2026-10-24T12:00:00.000Z"),
    });
    const metadataPath = snapshotMetadataPath(snapshotPath);
    const metadata = JSON.parse(await readFile(metadataPath, "utf8")) as Record<string, unknown>;

    delete metadata.legacyFeedId;
    delete metadata.legacyFeedIds;
    await writeFile(metadataPath, `${JSON.stringify(metadata)}\n`);
    await assert.rejects(
      validateAwinSnapshot({
        snapshotPath,
        expectedContext: giftlabContext,
        workspace: path.join(directory, "workspace"),
        now: new Date("2026-10-24T13:00:00.000Z"),
      }),
      /feed identity does not match configuration/,
    );

    metadata.legacyFeedId = "999999";
    await writeFile(metadataPath, `${JSON.stringify(metadata)}\n`);
    await assert.rejects(
      validateAwinSnapshot({
        snapshotPath,
        expectedContext: giftlabContext,
        workspace: path.join(directory, "workspace"),
        now: new Date("2026-10-24T13:00:00.000Z"),
      }),
      /feed identity does not match configuration/,
    );
  });
});

test("multi-feed Legacy snapshots namespace colliding product IDs and activate atomically", async () => {
  await withTempDirectory(async (directory) => {
    const headers = [
      "aw_deep_link", "product_name", "aw_product_id", "merchant_image_url",
      "description", "merchant_category", "search_price", "merchant_name",
      "merchant_id", "aw_image_url", "currency", "merchant_deep_link",
      "in_stock", "is_for_sale", "stock_status", "data_feed_id",
    ];
    const sourcePaths = ["118332", "118395"].map((feedId, index) => {
      const sourcePath = path.join(directory, `grabo-${feedId}.csv.gz`);
      const values = [
        `https://www.awin1.com/cread.php?awinmid=129497&feed=${feedId}`,
        index === 0 ? "GRABO Vacuum Lifter" : "Nemo Underwater Drill",
        "shared-1",
        `https://images.example.test/${feedId}.jpg`,
        "A complete power tool",
        "Power Tools",
        index === 0 ? "199.00" : "399.00",
        index === 0 ? "GRABO" : "Nemo Power Tools",
        "129497",
        `https://images.example.test/${feedId}.jpg`,
        "USD",
        `https://grabo.example.test/${feedId}`,
        "1", "1", "instock", feedId,
      ];
      return { sourcePath, text: `${headers.join(",")}\n${values.map((value) => `"${value}"`).join(",")}\n` };
    });
    for (const source of sourcePaths) {
      await writeFile(source.sourcePath, gzipSync(source.text));
    }

    const snapshotPath = path.join(directory, "grabo.csv.gz");
    const graboContext = { ...context, advertiserId: "129497" };
    const metadata = await createAndValidateAwinLegacySnapshot({
      context: graboContext,
      sourcePaths: sourcePaths.map((source) => source.sourcePath),
      outputPath: snapshotPath,
      workspace: path.join(directory, "workspace"),
      now: new Date("2026-12-02T12:00:00.000Z"),
    });
    assert.deepEqual(metadata.legacyFeedIds, ["118332", "118395"]);
    assert.equal(metadata.inspection.validProducts, 2);
    assert.equal(metadata.inspection.duplicateProductIds, 0);

    const validated = await validateAwinSnapshot({
      snapshotPath,
      expectedContext: graboContext,
      workspace: path.join(directory, "workspace"),
      now: new Date("2026-12-02T13:00:00.000Z"),
    });
    const staged: AffiliateProduct[] = [];
    const repository: AffiliateProductImportRepository = {
      async beginImport() { return "grabo-multi-feed"; },
      async stageProducts(_importId, products) { staged.push(...products); },
      async finalizeImport() {
        return { activatedProducts: staged.length, cleanupWarnings: [] };
      },
      async failImport() { assert.fail("valid multi-feed snapshot should not fail"); },
    };
    await runAwinProductImport({
      context: graboContext,
      records: readValidatedSnapshotRecords(snapshotPath, validated),
      repository,
      normalizeProduct: getAwinSnapshotNormalizer(validated),
      advertiserRegistry: [{
        key: "grabo-test",
        advertiserId: "129497",
        displayName: "GRABO",
        locale: "en_US",
        importEnabled: true,
        recommendationEnabled: true,
        matchingPolicy: "grabo-tools",
        importSafeguards: { minimumValidProducts: 1 },
      } satisfies AwinAdvertiserConfig],
    });
    assert.deepEqual(
      staged.map((product) => product.externalProductId).sort(),
      ["118332:shared-1", "118395:shared-1"],
    );
  });
});
test("snapshot validation rejects checksum mismatches", async () => {
  await withTempDirectory(async (directory) => {
    const { snapshotPath } = await createSnapshot(directory);
    await appendFile(snapshotPath, " ", { encoding: "utf8" });
    await assert.rejects(
      validateAwinSnapshot({
        snapshotPath,
        expectedContext: context,
        now: new Date("2026-10-16T13:00:00.000Z"),
      }),
      /checksum or byte length/,
    );
  });
});

test("snapshot validation rejects advertiser and locale mismatches", async () => {
  await withTempDirectory(async (directory) => {
    const { snapshotPath } = await createSnapshot(directory);
    await assert.rejects(
      validateAwinSnapshot({
        snapshotPath,
        expectedContext: { ...context, advertiserId: "90002" },
        now: new Date("2026-10-16T13:00:00.000Z"),
      }),
      /does not match the requested feed/,
    );
    await assert.rejects(
      validateAwinSnapshot({
        snapshotPath,
        expectedContext: { ...context, locale: "en_GB" },
        now: new Date("2026-10-16T13:00:00.000Z"),
      }),
      /does not match the requested feed/,
    );
  });
});

test("snapshot download rejects truncated JSONL without publishing artifacts", async () => {
  await withTempDirectory(async (directory) => {
    const snapshotPath = path.join(directory, "truncated.jsonl");
    await assert.rejects(
      downloadAndValidateAwinSnapshot({
        context,
        apiToken: "test-token",
        outputPath: snapshotPath,
        fetchImpl: async () =>
          new Response(`${JSON.stringify(validRecord("1"))}\n{"id":`, {
            status: 200,
          }),
      }),
      /malformed JSONL/,
    );
    await assert.rejects(readFile(snapshotPath), /ENOENT/);
    await assert.rejects(readFile(snapshotMetadataPath(snapshotPath)), /ENOENT/);
  });
});

test("snapshot download rejects terminal feed errors", async () => {
  await withTempDirectory(async (directory) => {
    const snapshotPath = path.join(directory, "terminal.jsonl");
    await assert.rejects(
      downloadAndValidateAwinSnapshot({
        context,
        apiToken: "test-token",
        outputPath: snapshotPath,
        fetchImpl: async () =>
          responseFor([
            validRecord("1"),
            { error: 500, message: "Feed generation failed" },
          ]),
      }),
      /Feed generation failed/,
    );
    await assert.rejects(readFile(snapshotPath), /ENOENT/);
  });
});

test("snapshot imports fail safely when staging fails", async () => {
  await withTempDirectory(async (directory) => {
    const { snapshotPath } = await createSnapshot(directory);
    const metadata = await validateAwinSnapshot({
      snapshotPath,
      expectedContext: context,
      now: new Date("2026-10-16T13:00:00.000Z"),
    });
    let failed = false;
    let finalized = false;
    const repository: AffiliateProductImportRepository = {
      async beginImport() {
        return "failed-snapshot-import";
      },
      async stageProducts() {
        throw new Error("synthetic staging failure");
      },
      async finalizeImport() {
        finalized = true;
        return { activatedProducts: 0, cleanupWarnings: [] };
      },
      async failImport() {
        failed = true;
      },
    };

    await assert.rejects(
      runAwinProductImport({
        context,
        records: readValidatedSnapshotRecords(snapshotPath, metadata),
        repository,
        batchSize: 1,
      }),
      /synthetic staging failure/,
    );
    assert.equal(failed, true);
    assert.equal(finalized, false);
  });
});

test("stale and metadata-tampered snapshots are rejected", async () => {
  await withTempDirectory(async (directory) => {
    const { snapshotPath } = await createSnapshot(directory);
    await assert.rejects(
      validateAwinSnapshot({
        snapshotPath,
        expectedContext: context,
        now: new Date("2026-10-18T13:00:00.000Z"),
      }),
      /stale/,
    );

    const metadataPath = snapshotMetadataPath(snapshotPath);
    const metadata = JSON.parse(await readFile(metadataPath, "utf8")) as {
      inspection: { validProducts: number };
    };
    metadata.inspection.validProducts += 1;
    await writeFile(metadataPath, `${JSON.stringify(metadata)}\n`, { mode: 0o600 });
    await assert.rejects(
      validateAwinSnapshot({
        snapshotPath,
        expectedContext: context,
        now: new Date("2026-10-16T13:00:00.000Z"),
      }),
      /validation results do not match/,
    );
  });
});
