import assert from "node:assert/strict";
import test from "node:test";
import {
  assertValidAwinDataFeedKey,
  createAwinLegacyFeedListLoader,
  fetchAwinLegacyFeedList,
  parseAwinLegacyFeedList,
  resolveAwinLegacyFeed,
  validateAwinLegacyDownloadUrl,
} from "./legacyFeedList";

const KEY = "feed-key_123";
const giftlabUrl =
  `https://productdata.awin.com/datafeed/download/apikey/${KEY}/fid/105668/` +
  "format/csv/delimiter/%2C/compression/gzip/";

function row(overrides: Partial<Record<string, string>> = {}): string {
  const values = {
    advertiserId: "95201", advertiserName: "Giftlab", region: "US", membership: "active",
    format: "Awin", feedId: "105668", feedName: "Default", language: "English",
    vertical: "General", imported: "2026-11-29 01:00:00", checked: "2026-11-29 02:00:00",
    count: "2426", url: giftlabUrl, ...overrides,
  };
  return [values.advertiserId, values.advertiserName, values.region, values.membership,
    values.format, values.feedId, values.feedName, values.language, values.vertical,
    values.imported, values.checked, values.count, values.url]
    .map((value) => value.includes(",") ? `"${value.replaceAll('"', '""')}"` : value)
    .join(",");
}

test("parses documented feed-list rows with or without a header", () => {
  const header = "Advertiser ID,Advertiser Name,Primary Region,Membership Status,Datafeed Format,Feed ID,Feed Name,Language,Vertical,Last Imported,Last Checked,No of products,URL";
  for (const csv of [row(), `${header}\n${row({ advertiserName: "Giftlab, Inc." })}\n`]) {
    const [entry] = parseAwinLegacyFeedList(csv);
    assert.equal(entry.advertiserId, "95201");
    assert.equal(entry.feedId, "105668");
    assert.equal(entry.productCount, 2426);
  }
});

test("resolves an exact advertiser/feed identity and legacy format", () => {
  const entry = resolveAwinLegacyFeed(parseAwinLegacyFeedList(row()), {
    advertiserId: "95201", feedId: "105668", expectedLanguage: "English", dataFeedKey: KEY,
  });
  assert.equal(entry.feedName, "Default");
});

test("rejects missing, ambiguous, mismatched, and enhanced entries", () => {
  const entries = parseAwinLegacyFeedList(row());
  const options = { advertiserId: "95201", feedId: "105668", expectedLanguage: "English", dataFeedKey: KEY };
  assert.throws(() => resolveAwinLegacyFeed([], options), /not found/);
  assert.throws(() => resolveAwinLegacyFeed([...entries, ...entries], options), /ambiguous/);
  assert.throws(() => resolveAwinLegacyFeed(parseAwinLegacyFeedList(row({ advertiserId: "96879" })), options), /different advertiser/);
  assert.throws(() => resolveAwinLegacyFeed(parseAwinLegacyFeedList(row({ format: "Google" })), options), /not in Awin legacy format/);
  assert.throws(() => resolveAwinLegacyFeed(parseAwinLegacyFeedList(row({ language: "German" })), options), /unexpected language/);
});

test("requires a valid data-feed key and trusted gzip CSV URL", () => {
  assert.throws(() => assertValidAwinDataFeedKey(""), /not configured/);
  assert.throws(() => assertValidAwinDataFeedKey("bad/key"), /invalid/);
  assert.throws(() => validateAwinLegacyDownloadUrl(giftlabUrl.replace("productdata.awin.com", "evil.test"), {
    dataFeedKey: KEY, feedId: "105668",
  }), /untrusted/);
  assert.throws(() => validateAwinLegacyDownloadUrl(giftlabUrl.replace("compression/gzip", "compression/none"), {
    dataFeedKey: KEY, feedId: "105668",
  }), /incompatible/);
});

test("fetch errors redact credentials and the loader requests the list once", async () => {
  await assert.rejects(
    fetchAwinLegacyFeedList({
      publisherId: "2673864", dataFeedKey: KEY,
      fetchImpl: async () => new Response(`failure ${KEY}`, { status: 403 }),
    }),
    (error: Error) => !error.message.includes(KEY) && /HTTP 403/.test(error.message),
  );
  let calls = 0;
  const loader = createAwinLegacyFeedListLoader({
    publisherId: "2673864", dataFeedKey: KEY,
    fetchImpl: async () => { calls += 1; return new Response(row(), { status: 200 }); },
  });
  const [first, second] = await Promise.all([loader(), loader()]);
  assert.equal(calls, 1);
  assert.strictEqual(first, second);
});
