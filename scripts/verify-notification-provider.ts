/**
 * Checks both notification Resend keys WITHOUT sending any email.
 *
 *   NOTIFICATIONS_RESEND_API_KEY=re_... NOTIFICATIONS_RESEND_USAGE_API_KEY=re_... tsx scripts/verify-notification-provider.ts
 *   NOTIFICATIONS_RESEND_USAGE_API_KEY=re_... tsx scripts/verify-notification-provider.ts --usage-only
 *
 * --usage-only checks only the usage key (requests 4 and 5) and skips the sending-key checks. It
 * exists so the usage key can be verified on its own; it changes nothing about the worker, which
 * always requires both keys and re-checks the sending key at the start of every live run.
 *
 * Read-only requests only (none can send):
 *   Sending key (must be "Sending access"):
 *     1. GET /domains          must be refused with restricted_api_key (the worker's own check)
 *     2. GET /emails?limit=1   must be refused with restricted_api_key
 *     3. GET /usage            must be refused with restricted_api_key
 *   Usage key (must be "Full access"; used for GET /usage and nothing else, here as in the worker):
 *     4. GET /usage            must return valid daily and monthly usage, limits and reset times
 *     5. GET /usage again      counts must not go down between the two readings
 * Prints statuses, error names and the usage numbers (account totals, not secrets). Never prints
 * either key, and never makes a request that can send.
 */

import { loadWorkerConfig, looksLikeResendKey } from "../src/server/notifications/config";
import { ResendSendClient, ResendUsageClient } from "../src/server/notifications/resend";

const USER_AGENT = "giftperch-notifications/1";

async function refusedWithSendingKey(label: string, url: string, apiKey: string) {
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}`, "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await response.json().catch(() => null)) as { name?: string } | null;
    const error = typeof body?.name === "string" ? body.name : null;
    return { check: label, status: response.status, error, ok: response.status === 401 && error === "restricted_api_key" };
  } catch (error) {
    return { check: label, status: null, error: (error as Error).name, ok: false };
  }
}

async function main() {
  const usageOnly = process.argv.slice(2).includes("--usage-only");
  const config = loadWorkerConfig();
  const sendKey = config.apiKey;
  const usageKey = config.usageApiKey;
  if (!usageKey || !looksLikeResendKey(usageKey)) throw new Error("NOTIFICATIONS_RESEND_USAGE_API_KEY is missing or malformed");
  if (!usageOnly) {
    if (!sendKey || !looksLikeResendKey(sendKey)) throw new Error("NOTIFICATIONS_RESEND_API_KEY is missing or malformed (or pass --usage-only)");
    if (sendKey === usageKey) throw new Error("the two keys are the same; they must be separate keys");
  }

  const base = config.apiBaseUrl;
  const usageClient = new ResendUsageClient({ apiKey: usageKey, baseUrl: base });

  let sendKeyChecks: Record<string, unknown> | "skipped (--usage-only)" = "skipped (--usage-only)";
  let sendKeyIsSendingOnly: boolean | null = null;
  if (!usageOnly && sendKey) {
    const sender = new ResendSendClient({ apiKey: sendKey, baseUrl: base });
    const checks = {
      workerSendingOnlyCheck: await sender.confirmSendingOnly(),
      listEmails: await refusedWithSendingKey("GET /emails?limit=1", `${base}/emails?limit=1`, sendKey),
      usage: await refusedWithSendingKey("GET /usage", `${base}/usage`, sendKey),
    };
    sendKeyChecks = checks;
    sendKeyIsSendingOnly = checks.workerSendingOnlyCheck === "restricted" && checks.listEmails.ok && checks.usage.ok;
  }

  const first = await usageClient.readUsage();
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  const second = await usageClient.readUsage();
  const show = (read: typeof first) => ({
    status: read.httpStatus,
    code: read.code,
    usage: read.usage
      ? {
          dailyUsed: read.usage.dailyUsed,
          dailyLimit: read.usage.dailyLimit,
          dailyResetsAt: read.usage.dailyResetsAt?.toISOString() ?? null,
          monthlyUsed: read.usage.monthlyUsed,
          monthlyLimit: read.usage.monthlyLimit,
          monthlyResetsAt: read.usage.monthlyResetsAt?.toISOString() ?? null,
        }
      : null,
  });
  const usageReadable = first.usage !== null && second.usage !== null;
  const countsConsistent =
    usageReadable &&
    second.usage!.dailyUsed >= first.usage!.dailyUsed &&
    second.usage!.monthlyUsed >= first.usage!.monthlyUsed;
  const limitsAsConfigured =
    usageReadable && first.usage!.dailyLimit === 100 && first.usage!.monthlyLimit === 3000;

  console.log(
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        mode: usageOnly ? "usage_only" : "both_keys",
        sendingKey: typeof sendKeyChecks === "string" ? sendKeyChecks : { ...sendKeyChecks, sendingOnly: sendKeyIsSendingOnly },
        usageKey: { firstRead: show(first), secondRead: show(second) },
        summary: {
          keysAreDifferent: usageOnly ? "not checked (--usage-only)" : true,
          sendingKeyIsSendingOnly: sendKeyIsSendingOnly,
          usageReadable,
          countsConsistent,
          limitsMatchFreePlanPolicy: limitsAsConfigured,
          emailsSent: 0,
        },
      },
      null,
      2,
    ),
  );
  if ((!usageOnly && !sendKeyIsSendingOnly) || !usageReadable || !countsConsistent) process.exitCode = 2;
}

main().catch((error) => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
