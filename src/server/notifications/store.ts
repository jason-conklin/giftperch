/**
 * Thin wrapper over the notification database functions
 * (supabase/migrations/20261207150000_notification_delivery_core.sql). Service role only.
 * All state changes happen inside those functions, so concurrent workers stay consistent.
 */

import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NotificationKind } from "./config";
import type { SendResult } from "./resend";
import { createUnsubscribeToken, hashUnsubscribeToken, UNSUBSCRIBE_TOKEN_TTL_DAYS } from "./unsubscribeToken";

export type Claim = {
  deliveryId: string;
  claimToken: string;
  kind: NotificationKind;
  userId: string;
  attemptCount: number;
  retryingAmbiguous: boolean;
};

export type ReserveDecision =
  | "reserved"
  | "not_claimed"
  | "disabled"
  | "expired"
  | "idempotency_window_elapsed"
  | "consent_revoked"
  /** Occasion reminder: the same occasion was already reminded (or possibly) in this reminder's window. */
  | "recently_reminded"
  /** Delivery is restricted to allow-listed test accounts and this user isn't one (nothing changed). */
  | "not_in_test_scope"
  | "max_attempts"
  | "daily_quota"
  | "monthly_quota"
  | "usage_missing"
  | "usage_stale"
  | "usage_from_future"
  | "usage_invalid"
  | "usage_implausible"
  | "usage_below_ledger"
  | "usage_limit_mismatch"
  | "usage_regressed"
  | "awaiting_provider_count"
  | "controls_missing";

/**
 * Provider usage as the database judges it. observedAt is notification_clock() read just BEFORE the
 * provider counts were read (database clock, no worker skew). includesAttemptId names an attempt
 * the counts are known to include (usage taken from that attempt's own send response). The limits
 * are the provider's own (from GET /usage), or null when the reading didn't include them.
 */
export type UsageObservation = {
  dailyUsed: number;
  monthlyUsed: number;
  dailyLimit: number | null;
  monthlyLimit: number | null;
  observedAt: Date;
  includesAttemptId: number | null;
};

export type Reservation = {
  decision: ReserveDecision;
  attemptNumber: number | null;
  attemptId: number | null;
  reservedAt: Date | null;
  dailyRemaining: number | null;
  monthlyRemaining: number | null;
};

export type QuotaState = {
  usageOk: boolean;
  usageProblem: string | null;
  oursToday: number;
  oursMonth: number;
  inFlightToday: number;
  inFlightMonth: number;
  unconfirmedToday: number;
  unconfirmedMonth: number;
  dailyRemaining: number;
  monthlyRemaining: number;
  remaining: number;
};

export type Controls = {
  sending_enabled: boolean;
  occasion_reminders_enabled: boolean;
  daily_account_limit: number;
  daily_auth_reserve: number;
  daily_optional_cap: number;
  daily_safety_buffer: number;
  monthly_account_limit: number;
  monthly_auth_reserve: number;
  monthly_optional_cap: number;
  monthly_safety_buffer: number;
  usage_max_age_seconds: number;
  usage_reflection_grace_seconds: number;
  max_attempts: number;
};

export type DueSummaryRow = { kind: string; status: string; consent: boolean; kind_enabled: boolean; deliveries: number };

export type EnqueueInput = {
  kind: NotificationKind;
  userId: string;
  dedupeKey: string;
  scheduledFor: Date;
  expiresAt: Date;
};

export type EnqueueResult = "queued" | "duplicate" | "not_opted_in";

export type RescheduleOutcome = "rescheduled" | "not_claimed" | "already_attempted" | "invalid_window";

/**
 * Who optional notifications may currently be delivered to (notification_controls.delivery_scope).
 * `test_only`: only the allow-listed test accounts in notification_test_recipients (internal user ids).
 * `unknown`: the scope can't be read or has an unexpected value; callers must treat it as "nobody".
 */
export type DeliveryScope =
  | { mode: "all" }
  | { mode: "test_only"; userIds: ReadonlySet<string> }
  | { mode: "unknown" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface NotificationStore {
  createRun(mode: "dry_run" | "live"): Promise<string>;
  finishRun(
    runId: string,
    outcome: "completed" | "stopped" | "failed",
    stopReason: string | null,
    counts: Record<string, number>,
    usage: UsageObservation | null,
  ): Promise<void>;
  clock(): Promise<Date>;
  recover(): Promise<Record<string, number>>;
  claimNext(runId: string, kinds: NotificationKind[], leaseSeconds: number): Promise<Claim | null>;
  reserve(claim: Claim, usage: UsageObservation | null): Promise<Reservation>;
  recordResult(claim: Claim, attemptNumber: number, result: SendResult): Promise<void>;
  releaseClaim(claim: Claim, options: { skipReason?: string; errorCode?: string; delaySeconds?: number }): Promise<void>;
  /** Moves a claimed, never-attempted delivery to a later time (same identity, still sent at most once). */
  rescheduleClaim(claim: Claim, when: { scheduledFor: Date; expiresAt: Date; leadDays?: number }): Promise<RescheduleOutcome>;
  quotaState(usage: UsageObservation | null): Promise<QuotaState>;
  controls(): Promise<Controls | null>;
  /** Read once per run; the database re-checks the scope when queueing, claiming and reserving. */
  deliveryScope(): Promise<DeliveryScope>;
  /** The SHA-256 of the unsubscribe token stored when the delivery was queued. */
  unsubscribeTokenHash(deliveryId: string): Promise<string | null>;
  dueSummary(kinds: NotificationKind[]): Promise<DueSummaryRow[]>;
}

function one<T>(data: unknown): T | null {
  if (Array.isArray(data)) return (data[0] as T) ?? null;
  return (data as T) ?? null;
}

function fail(operation: string, error: { code?: string; message?: string } | null): never {
  // Error codes only: database messages can echo values.
  throw new Error(`notification store: ${operation} failed (${error?.code ?? "unknown"})`);
}

export class SupabaseNotificationStore implements NotificationStore {
  constructor(private readonly db: SupabaseClient) {}

  async createRun(mode: "dry_run" | "live") {
    const { data, error } = await this.db.from("notification_runs").insert({ mode }).select("id").single();
    if (error || !data) fail("createRun", error);
    return data.id as string;
  }

  async finishRun(runId: string, outcome: "completed" | "stopped" | "failed", stopReason: string | null, counts: Record<string, number>, usage: UsageObservation | null) {
    const { error } = await this.db
      .from("notification_runs")
      .update({
        outcome,
        stop_reason: stopReason,
        counts,
        finished_at: new Date().toISOString(),
        provider_daily_used: usage?.dailyUsed ?? null,
        provider_monthly_used: usage?.monthlyUsed ?? null,
      })
      .eq("id", runId);
    if (error) fail("finishRun", error);
  }

  async clock() {
    const { data, error } = await this.db.rpc("notification_clock");
    if (error || typeof data !== "string") fail("clock", error);
    return new Date(data);
  }

  async recover() {
    const { data, error } = await this.db.rpc("notification_recover");
    if (error) fail("recover", error);
    return one<Record<string, number>>(data) ?? {};
  }

  async claimNext(runId: string, kinds: NotificationKind[], leaseSeconds: number): Promise<Claim | null> {
    const { data, error } = await this.db.rpc("notification_claim_next", {
      p_run_id: runId,
      p_kinds: kinds,
      p_lease_seconds: leaseSeconds,
    });
    if (error) fail("claimNext", error);
    const row = one<{
      delivery_id: string;
      claim_token: string;
      kind: NotificationKind;
      user_id: string;
      attempt_count: number;
      retrying_ambiguous: boolean;
    }>(data);
    if (!row?.delivery_id) return null;
    return {
      deliveryId: row.delivery_id,
      claimToken: row.claim_token,
      kind: row.kind,
      userId: row.user_id,
      attemptCount: row.attempt_count,
      retryingAmbiguous: row.retrying_ambiguous,
    };
  }

  async reserve(claim: Claim, usage: UsageObservation | null): Promise<Reservation> {
    const { data, error } = await this.db.rpc("notification_reserve_send", {
      p_delivery_id: claim.deliveryId,
      p_claim_token: claim.claimToken,
      p_daily_used: usage?.dailyUsed ?? null,
      p_monthly_used: usage?.monthlyUsed ?? null,
      p_observed_at: usage?.observedAt.toISOString() ?? null,
      p_includes_attempt_id: usage?.includesAttemptId ?? null,
      p_daily_limit: usage?.dailyLimit ?? null,
      p_monthly_limit: usage?.monthlyLimit ?? null,
    });
    if (error) fail("reserve", error);
    const row = one<{
      decision: ReserveDecision;
      attempt_number: number | null;
      attempt_id: number | string | null;
      reserved_at: string | null;
      daily_remaining: number | null;
      monthly_remaining: number | null;
    }>(data);
    if (!row?.decision) fail("reserve", { code: "empty_reply" });
    return {
      decision: row.decision,
      attemptNumber: row.attempt_number,
      attemptId: row.attempt_id === null ? null : Number(row.attempt_id),
      reservedAt: row.reserved_at ? new Date(row.reserved_at) : null,
      dailyRemaining: row.daily_remaining,
      monthlyRemaining: row.monthly_remaining,
    };
  }

  async recordResult(claim: Claim, attemptNumber: number, result: SendResult) {
    const { error } = await this.db.rpc("notification_record_result", {
      p_delivery_id: claim.deliveryId,
      p_claim_token: claim.claimToken,
      p_attempt_number: attemptNumber,
      p_result: result.kind,
      p_http_status: result.httpStatus,
      p_error_code: result.kind === "accepted" ? null : result.code,
      p_provider_message_id: result.kind === "accepted" ? result.messageId : null,
      p_retry_after_seconds: result.kind === "rejected_retryable" ? result.retryAfterSeconds : null,
    });
    if (error) fail("recordResult", error);
  }

  async releaseClaim(claim: Claim, options: { skipReason?: string; errorCode?: string; delaySeconds?: number }) {
    const { error } = await this.db.rpc("notification_release_claim", {
      p_delivery_id: claim.deliveryId,
      p_claim_token: claim.claimToken,
      p_skip_reason: options.skipReason ?? null,
      p_error_code: options.errorCode ?? null,
      p_delay_seconds: options.delaySeconds ?? null,
    });
    if (error) fail("releaseClaim", error);
  }

  async rescheduleClaim(claim: Claim, when: { scheduledFor: Date; expiresAt: Date; leadDays?: number }) {
    const { data, error } = await this.db.rpc("notification_reschedule_claim", {
      p_delivery_id: claim.deliveryId,
      p_claim_token: claim.claimToken,
      p_scheduled_for: when.scheduledFor.toISOString(),
      p_expires_at: when.expiresAt.toISOString(),
      p_lead_days: when.leadDays ?? null,
    });
    if (error) fail("rescheduleClaim", error);
    return data as RescheduleOutcome;
  }

  async quotaState(usage: UsageObservation | null): Promise<QuotaState> {
    const { data, error } = await this.db.rpc("notification_quota_state", {
      p_daily_used: usage?.dailyUsed ?? null,
      p_monthly_used: usage?.monthlyUsed ?? null,
      p_observed_at: usage?.observedAt.toISOString() ?? null,
      p_includes_attempt_id: usage?.includesAttemptId ?? null,
      p_daily_limit: usage?.dailyLimit ?? null,
      p_monthly_limit: usage?.monthlyLimit ?? null,
    });
    if (error) fail("quotaState", error);
    const row = one<Record<string, unknown>>(data) ?? {};
    const n = (key: string) => Number(row[key] ?? 0);
    return {
      usageOk: row.usage_ok === true,
      usageProblem: (row.usage_problem as string | null) ?? null,
      oursToday: n("ours_today"),
      oursMonth: n("ours_month"),
      inFlightToday: n("in_flight_today"),
      inFlightMonth: n("in_flight_month"),
      unconfirmedToday: n("unconfirmed_today"),
      unconfirmedMonth: n("unconfirmed_month"),
      dailyRemaining: n("daily_remaining"),
      monthlyRemaining: n("monthly_remaining"),
      remaining: n("remaining"),
    };
  }

  async controls() {
    const { data, error } = await this.db.from("notification_controls").select("*").eq("id", true).maybeSingle();
    if (error) fail("controls", error);
    return (data as Controls | null) ?? null;
  }

  async unsubscribeTokenHash(deliveryId: string) {
    const { data, error } = await this.db
      .from("notification_deliveries")
      .select("unsubscribe_token_hash")
      .eq("id", deliveryId)
      .maybeSingle();
    if (error) fail("unsubscribeTokenHash", error);
    return ((data as { unsubscribe_token_hash?: string } | null)?.unsubscribe_token_hash ?? null) as string | null;
  }

  async deliveryScope(): Promise<DeliveryScope> {
    const controls = (await this.controls()) as (Controls & { delivery_scope?: unknown }) | null;
    if (controls?.delivery_scope === "all") return { mode: "all" };
    if (controls?.delivery_scope !== "test_only") return { mode: "unknown" };
    const { data, error } = await this.db.from("notification_test_recipients").select("user_id").limit(100);
    if (error) fail("deliveryScope", error);
    const ids = ((data ?? []) as { user_id: unknown }[]).map((row) => row.user_id);
    // Anything malformed fails closed: an empty allow-list means nobody can receive anything.
    if (!ids.every((id) => typeof id === "string" && UUID.test(id))) return { mode: "test_only", userIds: new Set() };
    return { mode: "test_only", userIds: new Set(ids as string[]) };
  }

  async dueSummary(kinds: NotificationKind[]) {
    const { data, error } = await this.db.rpc("notification_due_summary", { p_kinds: kinds });
    if (error) fail("dueSummary", error);
    return (data as DueSummaryRow[]) ?? [];
  }
}

/**
 * Queues one optional notification. Safe to call repeatedly (dedupe_key is unique) and from
 * concurrent runs; a user who hasn't opted in is never queued.
 */
export async function enqueueNotification(
  db: SupabaseClient,
  unsubscribeSecret: string,
  input: EnqueueInput,
): Promise<EnqueueResult> {
  const id = randomUUID();
  const token = createUnsubscribeToken(unsubscribeSecret, id);
  const unsubscribeExpires = new Date(input.scheduledFor.getTime() + UNSUBSCRIBE_TOKEN_TTL_DAYS * 86_400_000);
  const { data, error } = await db.rpc("notification_enqueue", {
    p_id: id,
    p_kind: input.kind,
    p_user_id: input.userId,
    p_dedupe_key: input.dedupeKey,
    p_scheduled_for: input.scheduledFor.toISOString(),
    p_expires_at: input.expiresAt.toISOString(),
    p_unsubscribe_token_hash: hashUnsubscribeToken(token),
    p_unsubscribe_expires_at: unsubscribeExpires.toISOString(),
  });
  if (error) fail("enqueue", error);
  return data as EnqueueResult;
}
