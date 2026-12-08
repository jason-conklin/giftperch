/**
 * Optional notification worker: occasion reminders, GiftPerch's only optional notification email.
 *
 *   Dry run (default; can't send):
 *     tsx scripts/run-notifications.ts [--kind=occasion_reminder] [--assume-usage=12,340] [--record-run]
 *
 *   Live (refused unless every safety layer agrees; see src/server/notifications/config.ts):
 *     NOTIFICATIONS_MODE=live tsx scripts/run-notifications.ts --live --kind=... --confirm-project-ref=<ref> [--max-sends=40]
 *
 * Environment (server-only; never loaded from .env files by this script):
 *   NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   service-role database access
 *   NOTIFICATIONS_MODE                                    off (default) | dry_run | live
 *   NOTIFICATIONS_RESEND_API_KEY                          "Sending access" Resend key, mail.giftperch.com only
 *   NOTIFICATIONS_RESEND_USAGE_API_KEY                    "Full access" Resend key, used only for GET /usage
 *   NOTIFICATION_UNSUBSCRIBE_SECRET                       32+ random characters
 *   NOTIFICATIONS_FROM_EMAIL                              optional, must be on mail.giftperch.com
 *
 * A live run first queues the reminders due now (only while the occasion reminder switches are on),
 * then sends them. A dry run reports how many would be queued without writing anything. Any other
 * --kind is refused (the weekly digest and affiliate reports were retired).
 * Output is counts and codes only.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  isNotificationKind,
  loadWorkerConfig,
  NOTIFICATION_KINDS,
  usageKeyProblems,
  type NotificationKind,
} from "../src/server/notifications/config";
import {
  createOccasionReminderComposer,
  existingDeliveryKeys,
  queueDueOccasionReminders,
  SupabaseOccasionData,
  SupabaseOccasionReminderQueue,
} from "../src/server/notifications/occasionReminders";
import { SupabaseRecipientDirectory } from "../src/server/notifications/recipients";
import { ResendSendClient, ResendUsageClient } from "../src/server/notifications/resend";
import { SupabaseNotificationStore } from "../src/server/notifications/store";
import { runDry, runLive, type Composer, type Producer } from "../src/server/notifications/worker";

type Registry = {
  composers: Partial<Record<NotificationKind, Composer>>;
  producers: Partial<Record<NotificationKind, Producer>>;
};

/** The one registered kind: occasion reminders. */
function registry(db: SupabaseClient, siteUrl: string, unsubscribeSecret: string | null): Registry {
  const data = new SupabaseOccasionData(db);
  const queue = unsubscribeSecret ? new SupabaseOccasionReminderQueue(db, unsubscribeSecret) : null;
  return {
    composers: { occasion_reminder: createOccasionReminderComposer({ data, siteUrl }) },
    producers: {
      occasion_reminder: ({ write, scope }) =>
        queueDueOccasionReminders({
          data,
          queue: write ? queue : null,
          now: new Date(),
          scope,
          existingKeys: write ? undefined : (keys) => existingDeliveryKeys(db, keys),
        }),
    },
  };
}

function arg(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.slice(2).find((value) => value.startsWith(prefix))?.slice(prefix.length);
}
const flag = (name: string) => process.argv.slice(2).includes(`--${name}`);

function parseKinds(raw: string | undefined): NotificationKind[] {
  if (!raw) return [...NOTIFICATION_KINDS];
  const kinds = raw.split(",").map((value) => value.trim());
  const bad = kinds.filter((kind) => !isNotificationKind(kind));
  if (bad.length) throw new Error(`unknown kind(s): ${bad.join(", ")}`);
  return kinds as NotificationKind[];
}

function parseAssumedUsage(raw: string | undefined) {
  if (!raw) return null;
  const match = /^(\d{1,6}),(\d{1,7})$/.exec(raw);
  if (!match) throw new Error("--assume-usage must look like 12,340 (daily,monthly)");
  return { dailyUsed: Number(match[1]), monthlyUsed: Number(match[2]) };
}

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
  const db = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const store = new SupabaseNotificationStore(db);
  const config = loadWorkerConfig();
  const kinds = parseKinds(arg("kind"));
  const live = flag("live");
  const { composers, producers } = registry(db, config.siteUrl, config.unsubscribeSecret);
  const log = (event: string, fields: Record<string, unknown> = {}) =>
    console.log(JSON.stringify({ event, ...fields }));

  if (!live) {
    if (arg("max-sends") || arg("confirm-project-ref")) throw new Error("--max-sends and --confirm-project-ref only apply to --live");
    const assumedUsage = parseAssumedUsage(arg("assume-usage"));
    const keyProblems = usageKeyProblems(config);
    const report = await runDry({
      store,
      kinds,
      producers,
      assumedUsage,
      usageReader:
        !assumedUsage && keyProblems.length === 0
          ? new ResendUsageClient({ apiKey: config.usageApiKey as string, baseUrl: config.apiBaseUrl })
          : null,
      recordRun: flag("record-run"),
    });
    log("dry_run", { ...report, usageKeyProblems: assumedUsage ? [] : keyProblems });
    return;
  }

  if (arg("assume-usage")) throw new Error("--assume-usage is only allowed in a dry run");
  const ref = arg("confirm-project-ref");
  const host = new URL(url).hostname;
  const isLocal = ["127.0.0.1", "localhost"].includes(host);
  if (!isLocal && (!ref || host !== `${ref}.supabase.co`)) {
    throw new Error("--confirm-project-ref must match the Supabase project this run would write to");
  }

  const report = await runLive({
    config,
    liveRequested: true,
    nodeEnv: process.env.NODE_ENV,
    store,
    // Each client gets only its own key. runLive refuses before either is used unless both keys are
    // valid and different (liveSendingProblems) and the sending key proves to be sending-only.
    sender: new ResendSendClient({ apiKey: config.apiKey ?? "-", baseUrl: config.apiBaseUrl }),
    usageReader: new ResendUsageClient({ apiKey: config.usageApiKey ?? "-", baseUrl: config.apiBaseUrl }),
    directory: new SupabaseRecipientDirectory(db),
    composers,
    producers,
    kinds,
    maxSends: Number(arg("max-sends") ?? 40),
    // Resend's 10 requests/second limit is shared with Supabase Auth's SMTP sends: stay well below it.
    pacingMs: 1000,
    log,
  });
  log("live_run", report);
  if (report.outcome === "failed" || report.outcome === "refused") process.exitCode = 1;
}

main().catch((error) => {
  console.error(JSON.stringify({ event: "error", message: (error as Error).message.slice(0, 200) }));
  process.exitCode = 1;
});
