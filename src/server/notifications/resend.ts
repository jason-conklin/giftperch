/**
 * Minimal Resend REST clients for optional notifications (no SDK dependency). Both are separate
 * from the Supabase Auth SMTP integration, which keeps its own key.
 *
 * Two credentials, two clients, deliberately unable to stand in for each other:
 *   ResendSendClient   NOTIFICATIONS_RESEND_API_KEY: a "Sending access" key restricted to
 *                      mail.giftperch.com. Makes POST /emails, plus one GET /domains to confirm the
 *                      key really is sending-only (Resend refuses it with restricted_api_key).
 *   ResendUsageClient  NOTIFICATIONS_RESEND_USAGE_API_KEY: a "Full access" key, because Resend's
 *                      GET /usage requires one. This client can only ever make GET /usage: it has
 *                      no send method and no way to reach another path. That limits what this code
 *                      does with the key, not what the key itself is allowed to do at Resend.
 *
 * Every send outcome is classified so the worker never guesses:
 *   accepted            Resend returned an email id: sent.
 *   rejected_permanent  Resend refused the email itself (validation): retrying won't help.
 *   rejected_retryable  Resend refused the request and did not send (rate limit, quota, key or
 *                       account problem). stopRun says whether the whole run must stop.
 *   ambiguous           We can't know whether it was sent (timeout, network error, 5xx, odd reply).
 *                       Only ever retried with the same Idempotency-Key, inside Resend's 24-hour
 *                       idempotency window, so a retry can't produce a second email.
 *
 * Usage: GET /usage returns account-wide daily and monthly counts (Supabase Auth's SMTP emails
 * included), the limits and the reset times. Accepted sends may also carry x-resend-daily-quota and
 * x-resend-monthly-quota ("used" counts); when present they're used as an extra, fresher reading.
 */

export type ProviderUsage = {
  dailyUsed: number;
  monthlyUsed: number;
  /** null when the reading didn't include limits (quota headers) or there is no cap. */
  dailyLimit: number | null;
  monthlyLimit: number | null;
  dailyResetsAt: Date | null;
  monthlyResetsAt: Date | null;
};

export type SendResult =
  | { kind: "accepted"; messageId: string; httpStatus: number; usage: ProviderUsage | null }
  | { kind: "rejected_permanent"; code: string; httpStatus: number; usage: ProviderUsage | null }
  | {
      kind: "rejected_retryable";
      code: string;
      httpStatus: number;
      retryAfterSeconds: number;
      stopRun: boolean;
      usage: ProviderUsage | null;
    }
  | { kind: "ambiguous"; code: string; httpStatus: number | null; usage: ProviderUsage | null };

export type EmailPayload = {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
  tags?: { name: string; value: string }[];
};

/**
 * The result of one GET /usage. usage is null whenever reliable usage couldn't be established; code
 * says why ("ok" when usage is present):
 *   unauthorized          401/403 other than restricted_api_key (missing, invalid or revoked key)
 *   usage_key_restricted  401 restricted_api_key: a sending-only key was configured as the usage key
 *   rate_limited          429
 *   server_error          5xx
 *   unexpected_status     anything else that isn't 200
 *   malformed_response    200 whose body isn't a complete, plausible usage object
 *   timeout, network_error
 */
export type UsageReadResult = { usage: ProviderUsage | null; code: string; httpStatus: number | null };

/** Whether the sending key is confirmed to be sending-only. */
export type SendKeyCheck = "restricted" | "not_restricted" | "check_failed";

const USER_AGENT = "giftperch-notifications/1";
export const IDEMPOTENCY_PREFIX = "giftperch-notification-";

const DAILY_HEADER = "x-resend-daily-quota";
const MONTHLY_HEADER = "x-resend-monthly-quota";

/** Sanity bounds for provider counts and reset times. Anything outside them is "malformed". */
const MAX_COUNT = 10_000_000;
const CLOCK_TOLERANCE_MS = 5 * 60_000;
const DAILY_RESET_MAX_AHEAD_MS = 25 * 3_600_000;
const MONTHLY_RESET_MAX_AHEAD_MS = 32 * 86_400_000;

function parseCount(value: string | null): number | null {
  if (value === null || !/^\s*\d{1,9}\s*$/.test(value)) return null;
  return Number(value.trim());
}

/** Both headers must be present and be plain non-negative integers, or there is no reading. */
export function parseQuotaHeaders(headers: Headers): ProviderUsage | null {
  const dailyUsed = parseCount(headers.get(DAILY_HEADER));
  const monthlyUsed = parseCount(headers.get(MONTHLY_HEADER));
  if (dailyUsed === null || monthlyUsed === null) return null;
  return { dailyUsed, monthlyUsed, dailyLimit: null, monthlyLimit: null, dailyResetsAt: null, monthlyResetsAt: null };
}

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_COUNT;

function parseResetsAt(value: unknown, now: Date, maxAheadMs: number): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(value)) {
    return null;
  }
  const date = new Date(value);
  const ahead = date.getTime() - now.getTime();
  if (!Number.isFinite(ahead) || ahead < -CLOCK_TOLERANCE_MS || ahead > maxAheadMs + CLOCK_TOLERANCE_MS) return null;
  return date;
}

/** 23:59:59.xxx or 00:00:00.000 UTC: the end of a UTC day, as Resend reports it. */
function isUtcMidnight(date: Date): boolean {
  const msOfDay = date.getTime() % 86_400_000;
  return msOfDay === 0 || msOfDay >= 86_399_000;
}

type Window = { used: number; limit: number | null; resetsAt: Date };

function parseWindow(value: unknown, now: Date, maxAheadMs: number): Window | null {
  if (!value || typeof value !== "object") return null;
  const w = value as Record<string, unknown>;
  if (!isCount(w.used)) return null;
  // A null limit means no cap applies (paid sending subscription); a number must be a positive count.
  if (w.limit !== null && !(isCount(w.limit) && w.limit > 0)) return null;
  // sent and received, when present, are the parts of "used".
  if (w.sent !== undefined && !isCount(w.sent)) return null;
  if (w.received !== undefined && !isCount(w.received)) return null;
  if (isCount(w.sent) && isCount(w.received) && w.sent + w.received > w.used) return null;
  const resetsAt = parseResetsAt(w.resets_at, now, maxAheadMs);
  if (!resetsAt) return null;
  return { used: w.used, limit: w.limit as number | null, resetsAt };
}

/**
 * Validates a GET /usage body. Returns null unless both email windows are complete and plausible:
 * integer counts, positive or null limits, and reset times in the near future. (Daily usage may
 * exceed monthly usage just after the monthly cycle resets, so that isn't treated as an error.)
 */
export function parseUsageBody(body: unknown, now: Date = new Date()): ProviderUsage | null {
  if (!body || typeof body !== "object") return null;
  const root = body as Record<string, unknown>;
  if (root.object !== undefined && root.object !== "usage") return null;
  const emails = root.emails as Record<string, unknown> | undefined;
  if (!emails || typeof emails !== "object") return null;
  const daily = parseWindow(emails.daily, now, DAILY_RESET_MAX_AHEAD_MS);
  const monthly = parseWindow(emails.monthly, now, MONTHLY_RESET_MAX_AHEAD_MS);
  if (!daily || !monthly) return null;
  // The database counts our own daily sends per UTC day. Resend documents (and returns) a daily
  // reset at UTC midnight; if the returned reset time ever says otherwise, the two windows would
  // disagree, so there is no reliable reading.
  if (!isUtcMidnight(daily.resetsAt)) return null;
  return {
    dailyUsed: daily.used,
    monthlyUsed: monthly.used,
    dailyLimit: daily.limit,
    monthlyLimit: monthly.limit,
    dailyResetsAt: daily.resetsAt,
    monthlyResetsAt: monthly.resetsAt,
  };
}

export function sanitizeCode(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const code = value.trim().toLowerCase();
  return /^[a-z0-9_]{1,64}$/.test(code) ? code : fallback;
}

function retryAfter(headers: Headers): number {
  const raw = headers.get("retry-after") ?? headers.get("ratelimit-reset");
  const seconds = raw && /^\d{1,6}$/.test(raw.trim()) ? Number(raw.trim()) : 1;
  return Math.min(Math.max(seconds, 1), 3600);
}

const RESEND_ID = /^[A-Za-z0-9-]{1,128}$/;

/** Maps an HTTP reply from POST /emails to a SendResult. Exported for tests. */
export function classifySendResponse(status: number, body: unknown, headers: Headers): SendResult {
  const usage = parseQuotaHeaders(headers);
  const name = (body && typeof body === "object" ? (body as { name?: unknown }).name : undefined) ?? null;
  const code = sanitizeCode(name, `http_${status}`);

  if (status >= 200 && status < 300) {
    const id = body && typeof body === "object" ? (body as { id?: unknown }).id : undefined;
    if (typeof id === "string" && RESEND_ID.test(id)) {
      return { kind: "accepted", messageId: id, httpStatus: status, usage };
    }
    return { kind: "ambiguous", code: "malformed_success", httpStatus: status, usage };
  }

  if (status === 429) {
    if (code === "rate_limit_exceeded") {
      return { kind: "rejected_retryable", code, httpStatus: status, retryAfterSeconds: retryAfter(headers), stopRun: false, usage };
    }
    // daily_quota_exceeded, monthly_quota_exceeded or anything else: nothing more can go out now.
    return { kind: "rejected_retryable", code, httpStatus: status, retryAfterSeconds: 3600, stopRun: true, usage };
  }

  if (status === 409) {
    if (code === "concurrent_idempotent_requests") {
      return { kind: "ambiguous", code, httpStatus: status, usage };
    }
    // invalid_idempotent_request: this key was already used for a different payload, so an earlier
    // attempt reached Resend. Never send under a new key.
    return { kind: "rejected_permanent", code, httpStatus: status, usage };
  }

  if (status === 401 || status === 403 || status === 404 || status === 405) {
    // Key missing, invalid, restricted, suspended or inactive; unverified domain; wrong endpoint.
    // Resend did not send, and no other email in this run will succeed either.
    return { kind: "rejected_retryable", code, httpStatus: status, retryAfterSeconds: 3600, stopRun: true, usage };
  }

  if (status === 400 || status === 422) {
    return { kind: "rejected_permanent", code, httpStatus: status, usage };
  }

  // 5xx and anything unexpected: the request may have been processed.
  return { kind: "ambiguous", code, httpStatus: status, usage };
}

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export type ResendClientOptions = {
  apiKey: string;
  baseUrl: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  now?: () => Date;
};

async function readJson(response: Response): Promise<unknown> {
  try {
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

const errorName = (body: unknown) => (body && typeof body === "object" ? (body as { name?: unknown }).name : undefined);

function failureCode(error: unknown) {
  return (error as Error)?.name === "TimeoutError" ? "timeout" : "network_error";
}

abstract class ResendBase {
  readonly #apiKey: string;
  protected readonly baseUrl: string;
  protected readonly fetchImpl: FetchLike;
  protected readonly timeoutMs: number;
  protected readonly now: () => Date;

  constructor(options: ResendClientOptions) {
    if (!options.apiKey) throw new Error("Resend client needs an API key");
    this.#apiKey = options.apiKey;
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.now = options.now ?? (() => new Date());
  }

  protected request(path: "/usage" | "/emails" | "/domains", init: { method: "GET" | "POST"; body?: string; extraHeaders?: Record<string, string> }) {
    return this.fetchImpl(`${this.baseUrl}${path}`, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${this.#apiKey}`,
        "User-Agent": USER_AGENT,
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...init.extraHeaders,
      },
      body: init.body,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }

  /** Never reveal the key, even by accident (e.g. a logged object). */
  toJSON() {
    return { client: this.constructor.name, baseUrl: this.baseUrl };
  }
}

/**
 * Reads account usage with the Full access usage key. GET /usage only: this class has no other
 * request in it, so the key can't be used to send email from this code.
 */
export class ResendUsageClient extends ResendBase {
  async readUsage(): Promise<UsageReadResult> {
    let response: Response;
    try {
      response = await this.request("/usage", { method: "GET" });
    } catch (error) {
      return { usage: null, code: failureCode(error), httpStatus: null };
    }
    const body = await readJson(response);
    const status = response.status;
    if (status === 200) {
      const usage = parseUsageBody(body, this.now());
      return usage ? { usage, code: "ok", httpStatus: status } : { usage: null, code: "malformed_response", httpStatus: status };
    }
    const name = sanitizeCode(errorName(body), "");
    const code =
      name === "restricted_api_key"
        ? "usage_key_restricted"
        : status === 401 || status === 403
          ? "unauthorized"
          : status === 429
            ? "rate_limited"
            : status >= 500
              ? "server_error"
              : "unexpected_status";
    return { usage: null, code, httpStatus: status };
  }
}

/** Sends email with the sending-only key. Never reads usage except from its own send replies. */
export class ResendSendClient extends ResendBase {
  /**
   * Confirms the sending key is sending-only: Resend must refuse GET /domains with
   * restricted_api_key. A key that can read domains has broader access than this worker should
   * send with (for example the usage key put in the wrong secret), so the run is refused.
   */
  async confirmSendingOnly(): Promise<SendKeyCheck> {
    try {
      const response = await this.request("/domains", { method: "GET" });
      const body = await readJson(response);
      if (response.status === 401 && sanitizeCode(errorName(body), "") === "restricted_api_key") return "restricted";
      if (response.status === 200) return "not_restricted";
      return "check_failed";
    } catch {
      return "check_failed";
    }
  }

  async send(payload: EmailPayload, idempotencyKey: string): Promise<SendResult> {
    if (!idempotencyKey.startsWith(IDEMPOTENCY_PREFIX) || idempotencyKey.length > 256) {
      throw new Error("invalid idempotency key");
    }
    let response: Response;
    try {
      response = await this.request("/emails", {
        method: "POST",
        body: JSON.stringify(payload),
        extraHeaders: { "Idempotency-Key": idempotencyKey },
      });
    } catch (error) {
      return { kind: "ambiguous", code: failureCode(error), httpStatus: null, usage: null };
    }
    const body = await readJson(response);
    return classifySendResponse(response.status, body, response.headers);
  }
}
