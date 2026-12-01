import { loadEnvConfig } from "@next/env";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { spawn } from "node:child_process";
import {
  AWIN_ADVERTISERS,
  createAwinImportContext,
  getImportEnabledAwinAdvertisers,
  snapshotSlug,
  type AwinAdvertiserConfig,
} from "../src/server/awin/advertisers";
import {
  createAndValidateAwinLegacySnapshot,
  downloadAndValidateAwinSnapshot,
  type AwinSnapshotMetadata,
} from "../src/server/awin/snapshot";
import { runIsolatedAwinRefreshes } from "../src/server/awin/refreshIsolation";
import {
  createAwinLegacyFeedListLoader,
  resolveAwinLegacyFeed,
  validateAwinLegacyDownloadUrl,
  type AwinLegacyFeedListEntry,
} from "../src/server/awin/legacyFeedList";

loadEnvConfig(process.cwd());

const PROJECT_REF = "xtprcqvzpezaahumuewn";
const REQUEST_TIMEOUT_MS = 120_000;
const LEGACY_URL_ENV: Readonly<Record<string, string>> = {
  giftlab: "AWIN_LEGACY_FEED_URL_GIFTLAB",
  "love-is-a-rose": "AWIN_LEGACY_FEED_URL_LOVE_IS_A_ROSE",
};

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}

function sanitizedMessage(error: unknown): string {
  let message = error instanceof Error ? error.message : "Catalog refresh failed";
  for (const secret of [
    process.env.AWIN_API_TOKEN,
    process.env.AWIN_DATA_FEED_KEY,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    ...Object.values(LEGACY_URL_ENV).map((name) => process.env[name]),
  ]) {
    if (secret) message = message.replaceAll(secret, "[redacted]");
  }
  return message
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .slice(0, 1_000);
}

function argumentValues(name: string): string[] {
  const prefix = `--${name}=`;
  return process.argv.slice(2)
    .filter((value) => value.startsWith(prefix))
    .flatMap((value) => value.slice(prefix.length).split(","))
    .map((value) => value.trim())
    .filter(Boolean);
}

function projectRefFromUrl(value: string): string | null {
  try {
    const hostname = new URL(value).hostname;
    return hostname.endsWith(".supabase.co") ? hostname.split(".")[0] : null;
  } catch {
    return null;
  }
}

function triggerSource(): "schedule" | "manual" | "local" {
  if (process.env.GITHUB_EVENT_NAME === "schedule") return "schedule";
  if (process.env.GITHUB_ACTIONS === "true") return "manual";
  return "local";
}

async function createAttempt(
  supabase: SupabaseClient,
  advertiser: AwinAdvertiserConfig,
): Promise<string> {
  const { data, error } = await supabase
    .from("affiliate_catalog_refresh_attempts")
    .insert({
      advertiser_id: advertiser.advertiserId,
      locale: advertiser.locale,
      status: "running",
      trigger_source: triggerSource(),
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(error?.message || "Could not record refresh attempt.");
  return String(data.id);
}

async function completeAttempt(
  supabase: SupabaseClient,
  attemptId: string,
  values: Record<string, unknown>,
): Promise<void> {
  const { error } = await supabase
    .from("affiliate_catalog_refresh_attempts")
    .update({ ...values, completed_at: new Date().toISOString() })
    .eq("id", attemptId);
  if (error) throw new Error(`Could not complete refresh attempt: ${error.message}`);
}

async function downloadLegacySource(url: string, outputPath: string): Promise<void> {
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok || !response.body) {
    throw new Error(`Legacy feed download failed with HTTP ${response.status}.`);
  }
  await pipeline(
    Readable.fromWeb(response.body as never),
    createWriteStream(outputPath, { flags: "wx", mode: 0o600 }),
  );
}

async function createSnapshot(options: {
  advertiser: AwinAdvertiserConfig;
  workspace: string;
  publisherId: string;
  apiToken: string;
  dataFeedKey: string;
  loadLegacyFeedList: () => Promise<AwinLegacyFeedListEntry[]>;
}): Promise<{ path: string; metadata: AwinSnapshotMetadata }> {
  const { advertiser, workspace, publisherId, apiToken, dataFeedKey, loadLegacyFeedList } = options;
  const context = createAwinImportContext(publisherId, advertiser);
  const slug = snapshotSlug(advertiser);
  if (advertiser.feed?.format !== "legacy-csv-gzip") {
    const snapshotPath = path.join(workspace, `${slug}.jsonl`);
    const metadata = await downloadAndValidateAwinSnapshot({
      context,
      apiToken,
      outputPath: snapshotPath,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      workspace: process.cwd(),
    });
    return { path: snapshotPath, metadata };
  }

  const feedId = advertiser.feed.feedId?.trim();
  const language = advertiser.feed.language?.trim();
  if (!feedId || !language) {
    throw new Error(`Legacy feed identity is incomplete for ${advertiser.displayName}.`);
  }
  let legacyUrl: string;
  try {
    const feed = resolveAwinLegacyFeed(await loadLegacyFeedList(), {
      advertiserId: advertiser.advertiserId,
      feedId,
      expectedLanguage: language,
      dataFeedKey,
    });
    legacyUrl = feed.downloadUrl;
  } catch (error) {
    const envName = LEGACY_URL_ENV[advertiser.key];
    const override = envName ? process.env[envName]?.trim() : "";
    if (!override) throw error;
    legacyUrl = validateAwinLegacyDownloadUrl(override, { dataFeedKey, feedId });
  }
  const sourcePath = path.join(workspace, `${slug}-source.csv.gz`);
  await downloadLegacySource(legacyUrl, sourcePath);
  const snapshotPath = path.join(workspace, `${slug}.csv.gz`);
  const metadata = await createAndValidateAwinLegacySnapshot({
    context,
    sourcePath,
    outputPath: snapshotPath,
    workspace: process.cwd(),
  });
  return { path: snapshotPath, metadata };
}

async function runImport(
  advertiser: AwinAdvertiserConfig,
  snapshotPath: string,
): Promise<Record<string, unknown>> {
  const minimum = advertiser.importSafeguards?.minimumValidProducts ?? 1;
  const args = [
    "--import", "tsx", "scripts/import-awin-products.ts", "--write",
    `--advertiser=${advertiser.key}`,
    `--snapshot=${snapshotPath}`,
    `--minimum-products=${minimum}`,
    `--confirm-project-ref=${PROJECT_REF}`,
  ];
  const child = spawn(process.execPath, args, {
    cwd: process.cwd(),
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  const exitCode = await new Promise<number>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => resolve(code ?? 1));
  });
  if (exitCode !== 0) throw new Error(stderr || stdout || `Import exited with ${exitCode}.`);
  const jsonStart = stdout.lastIndexOf("\n{");
  if (jsonStart < 0) throw new Error("Import completed without a structured result.");
  return JSON.parse(stdout.slice(jsonStart + 1)) as Record<string, unknown>;
}

async function refreshAdvertiser(options: {
  supabase: SupabaseClient;
  advertiser: AwinAdvertiserConfig;
  publisherId: string;
  apiToken: string;
  dataFeedKey: string;
  loadLegacyFeedList: () => Promise<AwinLegacyFeedListEntry[]>;
}): Promise<{ advertiser: string; status: "succeeded" | "failed"; diagnostic?: string }> {
  const { supabase, advertiser, publisherId, apiToken, dataFeedKey, loadLegacyFeedList } = options;
  const attemptId = await createAttempt(supabase, advertiser);
  const workspace = await mkdtemp(path.join(os.tmpdir(), `giftperch-awin-${snapshotSlug(advertiser)}-`));
  try {
    const { path: snapshotPath, metadata } = await createSnapshot({
      advertiser, workspace, publisherId, apiToken, dataFeedKey, loadLegacyFeedList,
    });
    const result = await runImport(advertiser, snapshotPath);
    await completeAttempt(supabase, attemptId, {
      status: "succeeded",
      feed_observed_at: metadata.downloadedAt,
      feed_fingerprint: metadata.sha256,
      feed_format: metadata.format ?? "enhanced-jsonl",
      import_id: result.importId,
      record_count: result.recordsRead,
      valid_count: result.validProducts,
      activated_count: result.activatedProducts,
    });
    return { advertiser: advertiser.displayName, status: "succeeded" };
  } catch (error) {
    const diagnostic = sanitizedMessage(error);
    await completeAttempt(supabase, attemptId, { status: "failed", diagnostic });
    return { advertiser: advertiser.displayName, status: "failed", diagnostic };
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

async function main() {
  const publisherId = requiredEnv("AWIN_PUBLISHER_ID");
  const apiToken = requiredEnv("AWIN_API_TOKEN");
  // Validated lazily so an Enhanced-only refresh does not depend on legacy credentials.
  const dataFeedKey = process.env.AWIN_DATA_FEED_KEY?.trim() ?? "";
  const loadLegacyFeedList = createAwinLegacyFeedListLoader({
    publisherId,
    dataFeedKey,
    timeoutMs: REQUEST_TIMEOUT_MS,
  });
  const supabaseUrl = process.env.SUPABASE_URL?.trim() || requiredEnv("NEXT_PUBLIC_SUPABASE_URL");
  if (projectRefFromUrl(supabaseUrl) !== PROJECT_REF) {
    throw new Error("Catalog refresh is configured for an unexpected Supabase project.");
  }
  const supabase = createClient(supabaseUrl, requiredEnv("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const requested = argumentValues("advertiser");
  const enabled = getImportEnabledAwinAdvertisers();
  const selected: AwinAdvertiserConfig[] = requested.length === 0
    ? [...enabled]
    : requested.map((selection) => {
        const advertiser = AWIN_ADVERTISERS.find(
          (candidate) => candidate.key === selection || candidate.advertiserId === selection,
        );
        if (
          !advertiser ||
          !enabled.some((candidate) => candidate.advertiserId === advertiser.advertiserId)
        ) {
          throw new Error(`Advertiser is not enabled for refresh: ${selection}`);
        }
        return advertiser;
      });

  const results = await runIsolatedAwinRefreshes({
    advertisers: selected,
    refresh: (advertiser) =>
      refreshAdvertiser({
        supabase, advertiser, publisherId, apiToken, dataFeedKey, loadLegacyFeedList,
      }),
  });
  for (const result of results) console.log(JSON.stringify(result));
  const failed = results.filter((result) => result.status === "failed");
  console.log(JSON.stringify({ refreshed: results.length - failed.length, failed: failed.length }, null, 2));
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(sanitizedMessage(error));
  process.exitCode = 1;
});
