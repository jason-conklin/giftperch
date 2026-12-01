import { AwinFeedError } from "./feed";
import {
  LEGACY_AWIN_FEED_ID_COLUMN,
  LEGACY_AWIN_REQUIRED_COLUMNS,
} from "./legacyFeed";

const AWIN_FEED_LIST_ORIGIN = "https://ui.awin.com";
const AWIN_LEGACY_DOWNLOAD_ORIGIN = "https://productdata.awin.com";

export type AwinLegacyFeedListEntry = {
  advertiserId: string;
  advertiserName: string;
  primaryRegion: string;
  membershipStatus: string;
  format: string;
  feedId: string;
  feedName: string;
  language: string;
  vertical: string;
  lastImported: string;
  lastChecked: string;
  productCount: number;
  downloadUrl: string;
};

type ResolveLegacyFeedOptions = {
  advertiserId: string;
  feedId: string;
  expectedLanguage: string;
  dataFeedKey: string;
};

const EXPECTED_COLUMN_COUNT = 13;

function validNumericId(value: string): boolean {
  return /^\d+$/.test(value);
}

export function assertValidAwinDataFeedKey(value: string): string {
  const key = value.trim();
  if (!key) throw new AwinFeedError("AWIN_DATA_FEED_KEY is not configured.");
  if (!/^[A-Za-z0-9_-]+$/.test(key)) {
    throw new AwinFeedError("AWIN_DATA_FEED_KEY is invalid.");
  }
  return key;
}

export function buildAwinFeedListUrl(publisherId: string, dataFeedKey: string): string {
  if (!validNumericId(publisherId)) {
    throw new AwinFeedError("Awin publisher ID must be numeric.");
  }
  const key = assertValidAwinDataFeedKey(dataFeedKey);
  return `${AWIN_FEED_LIST_ORIGIN}/productdata-darwin-download/publisher/${publisherId}/${key}/1/feedList`;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else quoted = false;
      } else field += character;
      continue;
    }
    if (character === '"') {
      if (field) throw new AwinFeedError("Awin feed list contains malformed CSV.");
      quoted = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (character !== "\r") field += character;
  }
  if (quoted) throw new AwinFeedError("Awin feed list contains malformed CSV.");
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((candidate) => candidate.some((value) => value.trim()));
}

function isHeader(row: string[]): boolean {
  return row[0]?.replace(/^\uFEFF/, "").trim().toLowerCase() === "advertiser id";
}

export function parseAwinLegacyFeedList(text: string): AwinLegacyFeedListEntry[] {
  const rows = parseCsv(text);
  if (rows.length === 0) throw new AwinFeedError("Awin feed list is empty.");
  const dataRows = isHeader(rows[0]) ? rows.slice(1) : rows;
  return dataRows.map((row, index) => {
    if (row.length !== EXPECTED_COLUMN_COUNT) {
      throw new AwinFeedError(
        `Awin feed list row ${index + 1} has ${row.length} fields; expected ${EXPECTED_COLUMN_COUNT}.`,
      );
    }
    const [advertiserIdRaw, advertiserName, primaryRegion, membershipStatus,
      format, feedIdRaw, feedName, language, vertical, lastImported, lastChecked,
      productCountRaw, downloadUrl] = row;
    const advertiserId = advertiserIdRaw.replace(/^\uFEFF/, "").trim();
    const feedId = feedIdRaw.trim();
    // Enhanced/Google rows can use opaque feed IDs such as "F94". They must
    // remain parseable so the full list can be searched for numeric legacy IDs.
    if (!validNumericId(advertiserId) || !feedId) {
      throw new AwinFeedError(`Awin feed list row ${index + 1} has an invalid identity.`);
    }
    const productCount = Number(productCountRaw.trim());
    if (!Number.isInteger(productCount) || productCount < 0) {
      throw new AwinFeedError(`Awin feed list row ${index + 1} has an invalid product count.`);
    }
    return {
      advertiserId, advertiserName: advertiserName.trim(), primaryRegion: primaryRegion.trim(),
      membershipStatus: membershipStatus.trim(), format: format.trim(), feedId,
      feedName: feedName.trim(), language: language.trim(), vertical: vertical.trim(),
      lastImported: lastImported.trim(), lastChecked: lastChecked.trim(), productCount,
      downloadUrl: downloadUrl.trim(),
    };
  });
}

function pathValue(url: URL, name: string): string | null {
  const parts = url.pathname.split("/").filter(Boolean);
  const index = parts.indexOf(name);
  return index >= 0 && index + 1 < parts.length ? decodeURIComponent(parts[index + 1]) : null;
}

export function validateAwinLegacyDownloadUrl(
  value: string,
  options: { dataFeedKey: string; feedId: string },
): string {
  const key = assertValidAwinDataFeedKey(options.dataFeedKey);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AwinFeedError("Awin feed list returned an invalid legacy download URL.");
  }
  if (
    url.origin !== AWIN_LEGACY_DOWNLOAD_ORIGIN || url.username || url.password ||
    pathValue(url, "apikey") !== key || pathValue(url, "fid") !== options.feedId ||
    pathValue(url, "format")?.toLowerCase() !== "csv" ||
    pathValue(url, "compression")?.toLowerCase() !== "gzip"
  ) {
    throw new AwinFeedError("Awin feed list returned an untrusted or incompatible legacy download URL.");
  }
  return url.toString();
}

export function requireAwinLegacyDownloadColumns(value: string): string {
  const url = new URL(value);
  const parts = url.pathname.split("/").filter(Boolean);
  const columnsIndex = parts.indexOf("columns");
  if (columnsIndex < 0 || columnsIndex + 1 >= parts.length) {
    throw new AwinFeedError("Awin legacy download URL does not select feed columns.");
  }
  const selected = decodeURIComponent(parts[columnsIndex + 1])
    .split(",")
    .map((column) => column.trim())
    .filter(Boolean);
  const columns = new Set(selected);
  for (const required of [
    ...LEGACY_AWIN_REQUIRED_COLUMNS,
    LEGACY_AWIN_FEED_ID_COLUMN,
  ]) {
    columns.add(required);
  }
  parts[columnsIndex + 1] = encodeURIComponent([...columns].join(","));
  url.pathname = `/${parts.join("/")}`;
  return url.toString();
}

export function resolveAwinLegacyFeed(
  entries: readonly AwinLegacyFeedListEntry[],
  options: ResolveLegacyFeedOptions,
): AwinLegacyFeedListEntry {
  if (!validNumericId(options.advertiserId) || !validNumericId(options.feedId)) {
    throw new AwinFeedError("Configured Awin legacy feed identity is invalid.");
  }
  const matches = entries.filter((entry) => entry.feedId === options.feedId);
  if (matches.length === 0) throw new AwinFeedError("Configured Awin legacy feed was not found.");
  if (matches.length !== 1) throw new AwinFeedError("Configured Awin legacy feed is ambiguous.");
  const entry = matches[0];
  if (entry.advertiserId !== options.advertiserId) {
    throw new AwinFeedError("Configured Awin legacy feed belongs to a different advertiser.");
  }
  if (entry.format.toLowerCase() !== "awin") {
    throw new AwinFeedError("Configured Awin legacy feed is not in Awin legacy format.");
  }
  if (entry.language.toLowerCase() !== options.expectedLanguage.toLowerCase()) {
    throw new AwinFeedError("Configured Awin legacy feed uses an unexpected language.");
  }
  const validatedUrl = validateAwinLegacyDownloadUrl(entry.downloadUrl, {
    dataFeedKey: options.dataFeedKey,
    feedId: options.feedId,
  });
  return {
    ...entry,
    downloadUrl: requireAwinLegacyDownloadColumns(validatedUrl),
  };
}

export async function fetchAwinLegacyFeedList(options: {
  publisherId: string;
  dataFeedKey: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<AwinLegacyFeedListEntry[]> {
  const key = assertValidAwinDataFeedKey(options.dataFeedKey);
  const response = await (options.fetchImpl ?? fetch)(
    buildAwinFeedListUrl(options.publisherId, key),
    { method: "GET", redirect: "error", signal: options.signal },
  );
  if (!response.ok) {
    throw new AwinFeedError(`Awin feed list request failed with HTTP ${response.status}.`);
  }
  return parseAwinLegacyFeedList(await response.text());
}

export function createAwinLegacyFeedListLoader(options: {
  publisherId: string;
  dataFeedKey: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): () => Promise<AwinLegacyFeedListEntry[]> {
  let request: Promise<AwinLegacyFeedListEntry[]> | undefined;
  return () => (request ??= fetchAwinLegacyFeedList({
    ...options,
    signal: options.signal ?? (
      options.timeoutMs === undefined ? undefined : AbortSignal.timeout(options.timeoutMs)
    ),
  }));
}
