/**
 * The notification delivery worker. One run:
 *
 *   live:    confirm the sending key is sending-only -> recover stale work -> repeat { claim one
 *            due delivery -> look up the recipient -> compose -> read account usage (GET /usage,
 *            usage key) -> reserve (kill switches, consent, quota, all rechecked in the database
 *            under a lock) -> send with Idempotency-Key (sending key) -> record }
 *   dry run: read switches, due work, consent and the quota calculation. Claims nothing,
 *            reserves nothing, and has no client capable of sending.
 *
 * The usage key never reaches the sender and the sending key never reaches the usage reader: they
 * are separate clients built from separate settings.
 *
 * Reports and logs carry counts and codes only: never addresses, names or email content.
 */

import type { NotificationKind, WorkerConfig } from "./config";
import { isNotificationKind, liveSendingProblems } from "./config";
import { KIND_LABELS, renderNotificationEmail, type NotificationEmailContent } from "./emailLayout";
import { IDEMPOTENCY_PREFIX, type EmailPayload, type SendKeyCheck, type SendResult, type UsageReadResult } from "./resend";
import type { Claim, NotificationStore, QuotaState, ReserveDecision, UsageObservation } from "./store";
import { createUnsubscribeToken, oneClickUnsubscribeUrl, unsubscribePageUrl } from "./unsubscribeToken";

export type Recipient = { email: string; emailConfirmed: boolean };

export interface RecipientDirectory {
  lookup(userId: string): Promise<Recipient | null>;
}

/**
 * Builds one email's content immediately before it is sent, or says why not:
 *   { skip }   it shouldn't be sent at all (e.g. the occasion was deleted): the delivery is closed.
 *   { defer }  it isn't due yet after all (e.g. the person shortened their reminder lead time): the
 *              delivery is moved to the new time, keeping its identity, so it is still sent at most once.
 */
export type ComposerResult =
  | NotificationEmailContent
  | { skip: string }
  | { defer: { scheduledFor: Date; expiresAt: Date; leadDays?: number; reason: string } };
export type Composer = (input: { claim: Claim }) => Promise<ComposerResult>;

/**
 * Queues the notifications of one kind that are due now. Runs at the start of a live run, only when
 * the global and per-kind switches are on; with `write: false` (dry runs) it only counts.
 */
export type Producer = (options: { write: boolean }) => Promise<Record<string, number>>;

/** Reads account-wide usage (GET /usage). Can't send. */
export interface UsageReader {
  readUsage(): Promise<UsageReadResult>;
}

/** Sends email. Can't read account usage except from its own send replies. */
export interface EmailSender {
  confirmSendingOnly(): Promise<SendKeyCheck>;
  send(payload: EmailPayload, idempotencyKey: string): Promise<SendResult>;
}

export type Logger = (event: string, fields?: Record<string, string | number | boolean | null>) => void;

export type RunReport = {
  mode: "dry_run" | "live";
  runId: string | null;
  outcome: "completed" | "stopped" | "failed" | "refused";
  stopReason: string | null;
  counts: Record<string, number>;
  usage: { dailyUsed: number; monthlyUsed: number } | null;
  quota?: QuotaState;
  due?: { kind: string; status: string; consent: boolean; kindEnabled: boolean; deliveries: number }[];
  switches?: Record<string, boolean>;
  wouldSendAtMost?: number;
};

/** Reservation decisions that mean no further email may go out in this run. */
const STOP_DECISIONS = new Set<ReserveDecision>([
  "disabled",
  "daily_quota",
  "monthly_quota",
  "usage_missing",
  "usage_stale",
  "usage_from_future",
  "usage_invalid",
  "usage_implausible",
  "usage_below_ledger",
  "usage_limit_mismatch",
  "usage_regressed",
  "awaiting_provider_count",
  "controls_missing",
]);

const USAGE_REUSE_MS = 20_000;
const LEASE_SECONDS = 120;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function bump(counts: Record<string, number>, key: string) {
  counts[key] = (counts[key] ?? 0) + 1;
}

const singleLine = (value: string) => value.replace(/[\r\n]+/g, " ").trim().slice(0, 200);

export type LiveRunOptions = {
  config: WorkerConfig;
  liveRequested: boolean;
  nodeEnv?: string;
  store: NotificationStore;
  sender: EmailSender;
  usageReader: UsageReader;
  directory: RecipientDirectory;
  composers: Partial<Record<NotificationKind, Composer>>;
  producers?: Partial<Record<NotificationKind, Producer>>;
  kinds: NotificationKind[];
  maxSends: number;
  pacingMs?: number;
  log?: Logger;
};

export async function runLive(options: LiveRunOptions): Promise<RunReport> {
  const { config, store, sender, usageReader, directory, composers, log = () => {} } = options;
  const counts: Record<string, number> = {};
  const problems = liveSendingProblems(config, { liveRequested: options.liveRequested, nodeEnv: options.nodeEnv });
  // Only supported kinds with a composer; anything else (e.g. a retired kind) refuses the whole run.
  const kinds = options.kinds.filter((kind) => isNotificationKind(kind) && composers[kind]);
  if (problems.length > 0 || kinds.length === 0 || kinds.length !== options.kinds.length) {
    const reason = problems[0] ?? "no_composer_for_kind";
    log("refused", { reason });
    return { mode: "live", runId: null, outcome: "refused", stopReason: reason, counts, usage: null };
  }
  // The sending key must really be sending-only (e.g. not the full-access usage key put in the
  // wrong secret). If that can't be confirmed, nothing is sent.
  const keyCheck = await sender.confirmSendingOnly();
  if (keyCheck !== "restricted") {
    const reason = keyCheck === "not_restricted" ? "send_key_not_sending_only" : "send_key_check_failed";
    log("refused", { reason });
    return { mode: "live", runId: null, outcome: "refused", stopReason: reason, counts, usage: null };
  }

  const maxSends = Math.min(Math.max(Math.trunc(options.maxSends), 0), 40);
  const unsubscribeSecret = config.unsubscribeSecret as string;

  const runId = await store.createRun("live");
  let usage: UsageObservation | null = null;
  let usageReadAt = 0; // local time, only to decide when to re-read
  let outcome: "completed" | "stopped" | "failed" = "completed";
  let stopReason: string | null = null;

  try {
    const recovered = await store.recover();
    for (const [key, value] of Object.entries(recovered)) if (value) counts[`recovered_${key}`] = Number(value);

    // Queue what is due now, but only for kinds that are switched on: switched-off kinds create
    // no delivery records at all.
    const controls = await store.controls();
    for (const kind of kinds) {
      const producer = options.producers?.[kind];
      if (!producer || !controls?.sending_enabled || !kindSwitch(controls, kind)) continue;
      const produced = await producer({ write: true });
      for (const [key, value] of Object.entries(produced)) if (value) counts[`queue_${kind}_${key}`] = value;
    }

    let requests = 0;
    while (requests < maxSends) {
      const claim = await store.claimNext(runId, kinds, LEASE_SECONDS);
      if (!claim) break;
      bump(counts, "claimed");

      let recipient: Recipient | null;
      try {
        recipient = await directory.lookup(claim.userId);
      } catch {
        await store.releaseClaim(claim, { errorCode: "recipient_lookup_failed", delaySeconds: 900 });
        bump(counts, "recipient_lookup_failed");
        continue;
      }
      if (!recipient || !recipient.emailConfirmed || !recipient.email) {
        await store.releaseClaim(claim, { skipReason: "recipient_unavailable" });
        bump(counts, "skipped_recipient_unavailable");
        continue;
      }

      const composed = await (composers[claim.kind] as Composer)({ claim });
      if ("skip" in composed) {
        await store.releaseClaim(claim, { skipReason: composed.skip });
        bump(counts, `skipped_${composed.skip}`);
        continue;
      }
      if ("defer" in composed) {
        const outcome = await store.rescheduleClaim(claim, composed.defer);
        bump(counts, outcome === "rescheduled" ? `deferred_${composed.defer.reason}` : `defer_${outcome}`);
        continue;
      }
      if (composed.kind !== claim.kind) throw new Error("composer returned the wrong kind");

      const token = createUnsubscribeToken(unsubscribeSecret, claim.deliveryId);
      const rendered = renderNotificationEmail(composed, {
        siteUrl: config.siteUrl,
        preferencesUrl: `${config.siteUrl}/settings#notifications`,
        unsubscribeUrl: unsubscribePageUrl(config.siteUrl, token),
      });
      const payload: EmailPayload = {
        from: config.from,
        to: [recipient.email],
        subject: singleLine(rendered.subject),
        html: rendered.html,
        text: rendered.text,
        headers: {
          "List-Unsubscribe": `<${oneClickUnsubscribeUrl(config.siteUrl, token)}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
        tags: [{ name: "category", value: claim.kind }],
      };

      if (!usage || Date.now() - usageReadAt > USAGE_REUSE_MS) {
        const observedAt = await store.clock(); // database clock, read BEFORE the counts
        const read = await usageReader.readUsage(); // GET /usage only; never sends
        usageReadAt = Date.now();
        usage = read.usage ? toObservation(read, observedAt) : null;
        if (!usage) bump(counts, `usage_unavailable_${read.code}`);
      }

      const reservation = await store.reserve(claim, usage);
      if (reservation.decision !== "reserved" || reservation.attemptNumber === null) {
        bump(counts, `not_sent_${reservation.decision}`);
        if (STOP_DECISIONS.has(reservation.decision)) {
          outcome = "stopped";
          stopReason = reservation.decision;
          break;
        }
        continue;
      }

      requests += 1;
      const result = await sender.send(payload, `${IDEMPOTENCY_PREFIX}${claim.deliveryId}`);
      await store.recordResult(claim, reservation.attemptNumber, result);
      bump(counts, result.kind === "accepted" ? "sent" : `${result.kind}_${result.code}`);
      // If the send reply carried quota headers, its counts were read after this attempt was
      // reserved and include it. (Other recent sends are still treated as unconfirmed.)
      if (result.usage && reservation.reservedAt && reservation.attemptId !== null) {
        usage = {
          dailyUsed: result.usage.dailyUsed,
          monthlyUsed: result.usage.monthlyUsed,
          dailyLimit: null,
          monthlyLimit: null,
          observedAt: reservation.reservedAt,
          includesAttemptId: result.kind === "accepted" ? reservation.attemptId : null,
        };
        usageReadAt = Date.now();
      } else {
        usage = null; // re-read before the next reservation
      }

      if (result.kind === "rejected_retryable") {
        if (result.stopRun) {
          outcome = "stopped";
          stopReason = result.code;
          break;
        }
        await sleep(Math.min(result.retryAfterSeconds, 10) * 1000);
      }
      if (options.pacingMs) await sleep(options.pacingMs);
    }
    if (requests >= maxSends && outcome === "completed") {
      outcome = "stopped";
      stopReason = "max_sends_per_run";
    }
  } catch (error) {
    outcome = "failed";
    stopReason = "worker_error";
    log("worker_error", { message: (error as Error)?.message?.slice(0, 120) ?? "unknown" });
  } finally {
    await store.finishRun(runId, outcome, stopReason, counts, usage).catch(() => {
      log("finish_run_failed");
    });
  }

  log("run_finished", { outcome, stopReason, sent: counts.sent ?? 0 });
  return {
    mode: "live",
    runId,
    outcome,
    stopReason,
    counts,
    usage: usage ? { dailyUsed: usage.dailyUsed, monthlyUsed: usage.monthlyUsed } : null,
  };
}

export type DryRunOptions = {
  store: NotificationStore;
  /** Count what would be queued now (writes nothing). */
  producers?: Partial<Record<NotificationKind, Producer>>;
  usageReader: UsageReader | null;
  assumedUsage?: { dailyUsed: number; monthlyUsed: number } | null;
  kinds: NotificationKind[];
  recordRun?: boolean;
};

/** Reports what a live run would do. Claims, reserves and sends nothing. */
export async function runDry(options: DryRunOptions): Promise<RunReport> {
  const { store, kinds } = options;
  const counts: Record<string, number> = {};
  const controls = await store.controls();

  let usage: UsageObservation | null = null;
  let usageSource = "none";
  const observedAt = await store.clock();
  if (options.assumedUsage) {
    usage = { ...options.assumedUsage, dailyLimit: null, monthlyLimit: null, observedAt, includesAttemptId: null };
    usageSource = "assumed";
  } else if (options.usageReader) {
    const read = await options.usageReader.readUsage();
    usage = read.usage ? toObservation(read, observedAt) : null;
    usageSource = read.usage ? "provider_usage_endpoint" : `unavailable_${read.code}`;
  }
  bump(counts, `usage_source_${usageSource}`);

  const quota = await store.quotaState(usage);
  const due = (await store.dueSummary(kinds)).map((row) => ({
    kind: row.kind,
    status: row.status,
    consent: row.consent,
    kindEnabled: row.kind_enabled,
    deliveries: Number(row.deliveries),
  }));
  const eligible = due
    .filter((row) => row.consent && row.kindEnabled && controls?.sending_enabled)
    .reduce((sum, row) => sum + row.deliveries, 0);
  for (const row of due) {
    counts[`due_${row.kind}_${row.status}_${row.consent ? "consented" : "no_consent"}`] = row.deliveries;
  }
  for (const kind of kinds) {
    const producer = options.producers?.[kind];
    if (!producer) continue;
    const preview = await producer({ write: false });
    for (const [key, value] of Object.entries(preview)) if (value) counts[`would_queue_${kind}_${key}`] = value;
  }

  const switches = {
    sending_enabled: controls?.sending_enabled === true,
    occasion_reminders_enabled: controls?.occasion_reminders_enabled === true,
  };
  const wouldSendAtMost = quota.usageOk ? Math.min(eligible, quota.remaining, 40) : 0;

  let runId: string | null = null;
  if (options.recordRun) {
    runId = await store.createRun("dry_run");
    await store.finishRun(runId, "completed", null, { ...counts, would_send_at_most: wouldSendAtMost }, usage);
  }

  return {
    mode: "dry_run",
    runId,
    outcome: "completed",
    stopReason: quota.usageOk ? null : quota.usageProblem,
    counts,
    usage: usage ? { dailyUsed: usage.dailyUsed, monthlyUsed: usage.monthlyUsed } : null,
    quota,
    due,
    switches,
    wouldSendAtMost,
  };
}

function kindSwitch(controls: NonNullable<Awaited<ReturnType<NotificationStore["controls"]>>>, kind: NotificationKind) {
  return kind === "occasion_reminder" && controls.occasion_reminders_enabled === true;
}

function toObservation(read: UsageReadResult, observedAt: Date): UsageObservation | null {
  if (!read.usage) return null;
  return {
    dailyUsed: read.usage.dailyUsed,
    monthlyUsed: read.usage.monthlyUsed,
    dailyLimit: read.usage.dailyLimit,
    monthlyLimit: read.usage.monthlyLimit,
    observedAt,
    includesAttemptId: null,
  };
}

/** Plain-language label, e.g. for unsubscribe pages. */
export function kindName(kind: NotificationKind) {
  return KIND_LABELS[kind].name;
}
