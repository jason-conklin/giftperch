import assert from "node:assert/strict";
import test from "node:test";
import {
  isAllowedApiBaseUrl,
  isAllowedFrom,
  liveSendingProblems,
  loadWorkerConfig,
  parseMode,
  usageKeyProblems,
  type NotificationKind,
  type WorkerConfig,
} from "./config";
import { escapeHtml, renderNotificationEmail } from "./emailLayout";
import {
  classifySendResponse,
  parseQuotaHeaders,
  parseUsageBody,
  ResendSendClient,
  ResendUsageClient,
  type SendKeyCheck,
  type SendResult,
  type UsageReadResult,
} from "./resend";
import type { Claim, DeliveryScope, NotificationStore, QuotaState, Reservation } from "./store";
import {
  createUnsubscribeToken,
  hashUnsubscribeToken,
  isWellFormedUnsubscribeToken,
} from "./unsubscribeToken";
import { runDry, runLive, type Composer, type EmailSender, type UsageReader } from "./worker";

const SECRET = "s".repeat(40);
const DELIVERY = "6f1c2c4e-1f53-4b5e-9a7a-2f6d4c8b9e01";
const KEY = "re_unit_test_sending_key_0000";
const USAGE_KEY = "re_unit_test_usage_key_00000";

const liveConfig = (overrides: Partial<WorkerConfig> = {}): WorkerConfig => ({
  mode: "live",
  apiKey: KEY,
  usageApiKey: USAGE_KEY,
  apiBaseUrl: "http://127.0.0.1:59999",
  from: "GiftPerch <notifications@mail.giftperch.com>",
  siteUrl: "https://www.giftperch.com",
  unsubscribeSecret: SECRET,
  ...overrides,
});

// ---------------------------------------------------------------------------
// Configuration and kill switches
// ---------------------------------------------------------------------------

test("mode is off unless exactly dry_run or live", () => {
  for (const value of [undefined, "", "true", "on", "LIVE", "Live ", "yes", "1"]) {
    assert.equal(parseMode(value), value === "Live " ? "off" : "off", String(value));
  }
  assert.equal(parseMode("live"), "live");
  assert.equal(parseMode(" dry_run "), "dry_run");
  assert.equal(loadWorkerConfig({}).mode, "off");
});

test("live sending needs every layer, and tests can only reach a loopback fake", () => {
  assert.deepEqual(liveSendingProblems(liveConfig(), { liveRequested: true, nodeEnv: "test" }), []);
  assert.ok(liveSendingProblems(liveConfig(), { liveRequested: false }).includes("live_flag_missing"));
  assert.ok(liveSendingProblems(liveConfig({ mode: "dry_run" }), { liveRequested: true }).includes("env_mode_not_live"));
  assert.ok(liveSendingProblems(liveConfig({ apiKey: null }), { liveRequested: true }).includes("api_key_missing_or_malformed"));
  assert.ok(liveSendingProblems(liveConfig({ usageApiKey: null }), { liveRequested: true }).includes("usage_api_key_missing_or_malformed"));
  assert.ok(liveSendingProblems(liveConfig({ usageApiKey: "not-a-key" }), { liveRequested: true }).includes("usage_api_key_missing_or_malformed"));
  assert.ok(liveSendingProblems(liveConfig({ unsubscribeSecret: "short" }), { liveRequested: true }).includes("unsubscribe_secret_missing_or_short"));
  assert.ok(liveSendingProblems(liveConfig({ from: "x@gmail.com" }), { liveRequested: true }).includes("from_not_on_sending_domain"));
  assert.ok(liveSendingProblems(liveConfig({ apiBaseUrl: "https://evil.example" }), { liveRequested: true }).includes("api_url_not_allowed"));
  assert.ok(
    liveSendingProblems(liveConfig({ apiBaseUrl: "https://api.resend.com" }), { liveRequested: true, nodeEnv: "test" }).includes("real_api_in_test"),
  );
});

test("two separate keys: the usage key must exist, be well-formed and differ from the sending key", () => {
  const env = { NOTIFICATIONS_RESEND_API_KEY: ` ${KEY} `, NOTIFICATIONS_RESEND_USAGE_API_KEY: USAGE_KEY };
  const config = loadWorkerConfig(env);
  assert.equal(config.apiKey, KEY);
  assert.equal(config.usageApiKey, USAGE_KEY);
  assert.deepEqual(usageKeyProblems(config), []);
  assert.deepEqual(usageKeyProblems({ apiKey: KEY, usageApiKey: null }), ["usage_api_key_missing_or_malformed"]);
  assert.deepEqual(usageKeyProblems({ apiKey: KEY, usageApiKey: KEY }), ["usage_key_same_as_send_key"]);
  // The full-access key put in the sending slot as well is refused before anything is sent.
  assert.ok(
    liveSendingProblems(liveConfig({ apiKey: USAGE_KEY, usageApiKey: USAGE_KEY }), { liveRequested: true }).includes("usage_key_same_as_send_key"),
  );
  assert.equal(loadWorkerConfig({}).usageApiKey, null);
});

test("api base url and sender allow-lists", () => {
  assert.ok(isAllowedApiBaseUrl("https://api.resend.com"));
  assert.ok(isAllowedApiBaseUrl("http://127.0.0.1:4010"));
  assert.ok(!isAllowedApiBaseUrl("https://api.resend.com.evil.example"));
  assert.ok(!isAllowedApiBaseUrl("http://10.0.0.5"));
  assert.ok(isAllowedFrom("GiftPerch <notifications@mail.giftperch.com>"));
  assert.ok(isAllowedFrom("reminders@mail.giftperch.com"));
  assert.ok(!isAllowedFrom("GiftPerch <notifications@giftperch.com>"));
  assert.ok(!isAllowedFrom("GiftPerch <a@mail.giftperch.com.evil.io>"));
  assert.ok(!isAllowedFrom("GiftPerch <a@mail.giftperch.com"));
});

// ---------------------------------------------------------------------------
// Provider replies
// ---------------------------------------------------------------------------

const h = (values: Record<string, string>) => new Headers(values);

test("quota headers: both required, plain integers only", () => {
  assert.deepEqual(
    { ...parseQuotaHeaders(h({ "x-resend-daily-quota": "12", "x-resend-monthly-quota": "340" })) },
    { dailyUsed: 12, monthlyUsed: 340, dailyLimit: null, monthlyLimit: null, dailyResetsAt: null, monthlyResetsAt: null },
  );
  assert.equal(parseQuotaHeaders(h({ "x-resend-daily-quota": "12" })), null);
  assert.equal(parseQuotaHeaders(h({ "x-resend-daily-quota": "-1", "x-resend-monthly-quota": "3" })), null);
  assert.equal(parseQuotaHeaders(h({ "x-resend-daily-quota": "1e3", "x-resend-monthly-quota": "3" })), null);
});

test("send replies are classified conservatively", () => {
  const c = (status: number, body: unknown, headers: Record<string, string> = {}) => classifySendResponse(status, body, h(headers));
  assert.deepEqual(
    { kind: c(200, { id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }).kind },
    { kind: "accepted" },
  );
  assert.equal(c(200, {}).kind, "ambiguous");
  assert.equal(c(200, { id: "<script>" }).kind, "ambiguous");

  const rate = c(429, { name: "rate_limit_exceeded" }, { "retry-after": "2" }) as Extract<SendResult, { kind: "rejected_retryable" }>;
  assert.equal(rate.kind, "rejected_retryable");
  assert.equal(rate.stopRun, false);
  assert.equal(rate.retryAfterSeconds, 2);

  for (const name of ["daily_quota_exceeded", "monthly_quota_exceeded"]) {
    const quota = c(429, { name }) as Extract<SendResult, { kind: "rejected_retryable" }>;
    assert.equal(quota.kind, "rejected_retryable");
    assert.equal(quota.stopRun, true);
    assert.equal(quota.code, name);
  }
  for (const [status, name] of [[401, "missing_api_key"], [401, "restricted_api_key"], [403, "suspended_api_key"], [403, "validation_error"]] as const) {
    const r = c(status, { name }) as Extract<SendResult, { kind: "rejected_retryable" }>;
    assert.equal(r.kind, "rejected_retryable", `${status} ${name}`);
    assert.equal(r.stopRun, true);
  }
  assert.equal(c(422, { name: "missing_required_field" }).kind, "rejected_permanent");
  assert.equal(c(400, { name: "validation_error" }).kind, "rejected_permanent");
  assert.equal(c(409, { name: "invalid_idempotent_request" }).kind, "rejected_permanent");
  assert.equal(c(409, { name: "concurrent_idempotent_requests" }).kind, "ambiguous");
  assert.equal(c(500, { name: "application_error" }).kind, "ambiguous");
  assert.equal(c(503, null).kind, "ambiguous");
  // Provider error text is never passed through; only a sanitized code.
  assert.equal((c(422, { name: "Bad <b>name</b>", message: "secret@example.com" }) as { code: string }).code, "http_422");
});

test("network failures and timeouts are ambiguous, never 'not sent'", async () => {
  const client = new ResendSendClient({
    apiKey: KEY,
    baseUrl: "http://127.0.0.1:1",
    fetchImpl: async () => {
      throw new TypeError("fetch failed");
    },
  });
  const result = await client.send({ from: "a@mail.giftperch.com", to: ["x@example.test"], subject: "s", html: "h", text: "t" }, "giftperch-notification-x");
  assert.equal(result.kind, "ambiguous");
  await assert.rejects(client.send({ from: "", to: [], subject: "", html: "", text: "" }, "other-key"));
});

type Seen = { url: string; method?: string; headers: Record<string, string>; body?: unknown };
const recordingFetch = (seen: Seen[], reply: () => Response) => async (url: string, init: RequestInit) => {
  seen.push({ url, method: init.method, headers: init.headers as Record<string, string>, body: init.body });
  return reply();
};

test("the send request carries the idempotency key, the sending key and a user agent", async () => {
  const seen: Seen[] = [];
  const client = new ResendSendClient({
    apiKey: KEY,
    baseUrl: "http://127.0.0.1:1",
    fetchImpl: recordingFetch(seen, () => new Response(JSON.stringify({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }), { status: 200 })),
  });
  await client.send({ from: "a@mail.giftperch.com", to: ["x@example.test"], subject: "s", html: "h", text: "t" }, `giftperch-notification-${DELIVERY}`);
  assert.equal(seen[0].url, "http://127.0.0.1:1/emails");
  assert.equal(seen[0].method, "POST");
  assert.equal(seen[0].headers["Idempotency-Key"], `giftperch-notification-${DELIVERY}`);
  assert.equal(seen[0].headers.Authorization, `Bearer ${KEY}`);
  assert.equal(seen[0].headers["User-Agent"], "giftperch-notifications/1");
  assert.ok(!JSON.stringify(client).includes(KEY), "the key never appears when a client is serialized");
});

test("the sending key must prove it is sending-only", async () => {
  const check = async (reply: () => Response): Promise<SendKeyCheck> => {
    const seen: Seen[] = [];
    const client = new ResendSendClient({ apiKey: KEY, baseUrl: "http://127.0.0.1:1", fetchImpl: recordingFetch(seen, reply) });
    const result = await client.confirmSendingOnly();
    assert.equal(seen[0].url, "http://127.0.0.1:1/domains");
    assert.equal(seen[0].method, "GET");
    assert.equal(seen[0].body, undefined);
    return result;
  };
  assert.equal(await check(() => new Response(JSON.stringify({ name: "restricted_api_key" }), { status: 401 })), "restricted");
  assert.equal(await check(() => new Response(JSON.stringify({ data: [] }), { status: 200 })), "not_restricted");
  assert.equal(await check(() => new Response(JSON.stringify({ name: "invalid_api_key" }), { status: 403 })), "check_failed");
  assert.equal(await check(() => new Response("oops", { status: 500 })), "check_failed");
  const offline = new ResendSendClient({ apiKey: KEY, baseUrl: "http://127.0.0.1:1", fetchImpl: async () => { throw new TypeError("fetch failed"); } });
  assert.equal(await offline.confirmSendingOnly(), "check_failed");
});

const NOW = new Date("2026-12-07T19:00:00.000Z");
const usageBody = (overrides: { daily?: Record<string, unknown>; monthly?: Record<string, unknown>; root?: Record<string, unknown> } = {}) => ({
  object: "usage",
  emails: {
    daily: { sent: 5, used: 5, limit: 100, received: 0, resets_at: "2026-12-07T23:59:59.999Z", ...overrides.daily },
    monthly: { sent: 5, used: 5, limit: 3000, received: 0, resets_at: "2027-01-07T03:10:49.181Z", ...overrides.monthly },
  },
  domains: { used: 1, limit: 3 },
  rate_limit: { limit: 10, duration: "1000ms" },
  ...overrides.root,
});

test("GET /usage bodies are validated strictly; anything odd is no reading at all", () => {
  const ok = parseUsageBody(usageBody(), NOW);
  assert.equal(ok?.dailyUsed, 5);
  assert.equal(ok?.monthlyUsed, 5);
  assert.equal(ok?.dailyLimit, 100);
  assert.equal(ok?.monthlyLimit, 3000);
  assert.equal(ok?.monthlyResetsAt?.toISOString(), "2027-01-07T03:10:49.181Z");
  // Daily above monthly is real just after the monthly cycle resets (03:10 UTC on the 7th).
  assert.equal(parseUsageBody(usageBody({ daily: { used: 9, sent: 9 }, monthly: { used: 2, sent: 2 } }), NOW)?.dailyUsed, 9);
  // A null limit means "no cap" (paid subscription): accepted, our own limits still apply.
  assert.equal(parseUsageBody(usageBody({ monthly: { limit: null } }), NOW)?.monthlyLimit, null);
  // UTC midnight written either way is accepted.
  assert.equal(parseUsageBody(usageBody({ daily: { resets_at: "2026-12-08T00:00:00.000Z" } }), NOW)?.dailyUsed, 5);

  const bad: unknown[] = [
    null,
    "usage",
    {},
    usageBody({ root: { object: "email" } }),
    { object: "usage", emails: { daily: usageBody().emails.daily } },
    usageBody({ daily: { used: -1 } }),
    usageBody({ daily: { used: "5" } }),
    usageBody({ daily: { used: 5.5 } }),
    usageBody({ daily: { used: undefined } }),
    usageBody({ monthly: { used: 1e12 } }),
    usageBody({ daily: { limit: 0 } }),
    usageBody({ daily: { limit: "100" } }),
    usageBody({ daily: { sent: 4, received: 3 } }),
    usageBody({ daily: { resets_at: "tomorrow" } }),
    usageBody({ daily: { resets_at: "2026-12-07T10:00:00.000Z" } }),
    // A daily reset that isn't at UTC midnight would disagree with the database's UTC-day ledger.
    usageBody({ daily: { resets_at: "2026-12-08T05:00:00.000Z" } }),
    usageBody({ daily: { resets_at: "2026-12-07T23:30:00.000Z" } }),
    usageBody({ daily: { resets_at: "2026-12-10T00:00:00.000Z" } }),
    usageBody({ monthly: { resets_at: "2027-03-01T00:00:00.000Z" } }),
    usageBody({ monthly: { resets_at: null } }),
  ];
  for (const body of bad) assert.equal(parseUsageBody(body, NOW), null, JSON.stringify(body));
});

test("the usage client only ever makes GET /usage with the usage key, and can't send", async () => {
  const seen: Seen[] = [];
  const client = new ResendUsageClient({
    apiKey: USAGE_KEY,
    baseUrl: "http://127.0.0.1:1/",
    now: () => NOW,
    fetchImpl: recordingFetch(seen, () => new Response(JSON.stringify(usageBody()), { status: 200 })),
  });
  const result = await client.readUsage();
  assert.equal(result.code, "ok");
  assert.equal(result.usage?.dailyUsed, 5);
  assert.deepEqual(
    seen.map((r) => [r.url, r.method, r.body]),
    [["http://127.0.0.1:1/usage", "GET", undefined]],
  );
  assert.equal(seen[0].headers.Authorization, `Bearer ${USAGE_KEY}`);
  assert.equal(seen[0].headers["Idempotency-Key"], undefined);
  assert.equal("send" in client, false);
  assert.equal("confirmSendingOnly" in client, false);
  assert.ok(!JSON.stringify(client).includes(USAGE_KEY));
});

test("usage endpoint failures all mean no reading (fail closed), with a precise code", async () => {
  const read = async (reply: () => Response | Promise<Response>): Promise<UsageReadResult> =>
    new ResendUsageClient({ apiKey: USAGE_KEY, baseUrl: "http://127.0.0.1:1", now: () => NOW, fetchImpl: async () => reply() }).readUsage();
  const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status });
  const cases: [() => Response | Promise<Response>, string][] = [
    [json(401, { name: "restricted_api_key" }), "usage_key_restricted"],
    [json(401, { name: "missing_api_key" }), "unauthorized"],
    [json(403, { name: "invalid_api_key" }), "unauthorized"],
    [json(429, { name: "rate_limit_exceeded" }), "rate_limited"],
    [json(500, { name: "application_error" }), "server_error"],
    [json(404, { name: "not_found" }), "unexpected_status"],
    [json(200, { object: "usage" }), "malformed_response"],
    [() => new Response("<html>", { status: 200 }), "malformed_response"],
    [async () => { throw new TypeError("fetch failed"); }, "network_error"],
    [async () => { throw Object.assign(new Error("t"), { name: "TimeoutError" }); }, "timeout"],
  ];
  for (const [reply, code] of cases) {
    const result = await read(reply);
    assert.equal(result.usage, null, code);
    assert.equal(result.code, code);
  }
});

// ---------------------------------------------------------------------------
// Unsubscribe tokens
// ---------------------------------------------------------------------------

test("unsubscribe tokens are opaque, deterministic per delivery and secret-bound", () => {
  const token = createUnsubscribeToken(SECRET, DELIVERY);
  assert.ok(isWellFormedUnsubscribeToken(token));
  assert.equal(token, createUnsubscribeToken(SECRET, DELIVERY));
  assert.notEqual(token, createUnsubscribeToken("t".repeat(40), DELIVERY));
  assert.notEqual(token, createUnsubscribeToken(SECRET, "6f1c2c4e-1f53-4b5e-9a7a-2f6d4c8b9e02"));
  assert.ok(!token.includes(DELIVERY.slice(0, 8)));
  assert.match(hashUnsubscribeToken(token), /^[0-9a-f]{64}$/);
  assert.throws(() => createUnsubscribeToken("short", DELIVERY));
  for (const bad of ["", "abc", `${token}x`, token.replace(/.$/, "!"), null, 42]) {
    assert.equal(isWellFormedUnsubscribeToken(bad), false);
  }
});

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

test("email rendering escapes every dynamic value and includes footer links", () => {
  assert.equal(escapeHtml(`<a href="x">'&`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
  const email = renderNotificationEmail(
    {
      kind: "occasion_reminder",
      subject: "Your week",
      preheader: "<img src=x onerror=alert(1)>",
      eyebrow: "Occasion reminder",
      heading: "Maya's <birthday>",
      paragraphs: ["<script>alert(1)</script>"],
      button: { label: "Open GiftPerch", url: "https://www.giftperch.com/dashboard" },
    },
    {
      siteUrl: "https://www.giftperch.com",
      preferencesUrl: "https://www.giftperch.com/settings#notifications",
      unsubscribeUrl: "https://www.giftperch.com/unsubscribe?token=abc",
    },
  );
  assert.ok(!email.html.includes("<script>"));
  assert.ok(!email.html.includes("<img src=x"));
  assert.ok(email.html.includes("&lt;birthday&gt;"));
  assert.ok(email.html.includes("Unsubscribe</a>"));
  assert.ok(email.html.includes("https://www.giftperch.com/email/giftperch-logo-192.png"));
  assert.ok(email.text.includes("Unsubscribe: https://www.giftperch.com/unsubscribe?token=abc"));
  assert.throws(() =>
    renderNotificationEmail(
      { kind: "occasion_reminder", subject: "s", preheader: "p", eyebrow: "e", heading: "h", paragraphs: [], button: { label: "x", url: "javascript:alert(1)" } },
      { siteUrl: "https://www.giftperch.com", preferencesUrl: "https://www.giftperch.com/settings", unsubscribeUrl: "https://www.giftperch.com/u" },
    ),
  );
});

// ---------------------------------------------------------------------------
// Worker behaviour with fakes
// ---------------------------------------------------------------------------

class FakeStore implements NotificationStore {
  claims: Claim[] = [];
  reservations: Reservation[] = [];
  recorded: { attempt: number; result: SendResult }[] = [];
  released: { skipReason?: string; errorCode?: string }[] = [];
  runs: { mode: string; outcome?: string; stopReason?: string | null; counts?: Record<string, number> }[] = [];
  usages: (unknown | null)[] = [];
  claimCalls = 0;
  reserveCalls = 0;

  async createRun(mode: "dry_run" | "live") {
    this.runs.push({ mode });
    return `run-${this.runs.length}`;
  }
  async finishRun(_id: string, outcome: "completed" | "stopped" | "failed", stopReason: string | null, counts: Record<string, number>) {
    Object.assign(this.runs[this.runs.length - 1], { outcome, stopReason, counts });
  }
  async clock() {
    return new Date();
  }
  async recover() {
    return {};
  }
  async claimNext() {
    this.claimCalls += 1;
    return this.claims.shift() ?? null;
  }
  async reserve(_claim: Claim, usage: unknown) {
    this.reserveCalls += 1;
    this.usages.push(usage);
    return this.reservations.shift() ?? { decision: "reserved" as const, attemptNumber: 1, attemptId: 1, reservedAt: new Date(), dailyRemaining: 10, monthlyRemaining: 10 };
  }
  async recordResult(_claim: Claim, attempt: number, result: SendResult) {
    this.recorded.push({ attempt, result });
  }
  async releaseClaim(_claim: Claim, options: { skipReason?: string; errorCode?: string }) {
    this.released.push(options);
  }
  rescheduled: { scheduledFor: Date; expiresAt: Date; leadDays?: number }[] = [];
  async rescheduleClaim(_claim: Claim, when: { scheduledFor: Date; expiresAt: Date; leadDays?: number }) {
    this.rescheduled.push(when);
    return "rescheduled" as const;
  }
  async quotaState(usage: unknown): Promise<QuotaState> {
    return {
      usageOk: usage !== null,
      usageProblem: usage === null ? "usage_missing" : null,
      oursToday: 0,
      oursMonth: 0,
      inFlightToday: 0,
      inFlightMonth: 0,
      unconfirmedToday: 0,
      unconfirmedMonth: 0,
      dailyRemaining: usage === null ? 0 : 40,
      monthlyRemaining: usage === null ? 0 : 1500,
      remaining: usage === null ? 0 : 40,
    };
  }
  scope: DeliveryScope = { mode: "all" };
  /** The secret the deliveries were queued with (the worker's config uses the same one). */
  queuedWithSecret = "s".repeat(40);
  async unsubscribeTokenHash(deliveryId: string) {
    return hashUnsubscribeToken(createUnsubscribeToken(this.queuedWithSecret, deliveryId));
  }
  async deliveryScope() {
    return this.scope;
  }
  async controls() {
    return null;
  }
  async dueSummary() {
    return [{ kind: "occasion_reminder", status: "pending", consent: true, kind_enabled: false, deliveries: 3 }];
  }
}

const claim = (n: number, kind: NotificationKind = "occasion_reminder"): Claim => ({
  deliveryId: `6f1c2c4e-1f53-4b5e-9a7a-2f6d4c8b9e0${n}`,
  claimToken: `c${n}`,
  kind,
  userId: `u${n}`,
  attemptCount: 0,
  retryingAmbiguous: false,
});

class FakeSender implements EmailSender {
  sent: { to: string[]; key: string; headers?: Record<string, string> }[] = [];
  keyChecks = 0;
  constructor(
    private readonly results: SendResult[] = [],
    private readonly keyCheck: SendKeyCheck = "restricted",
  ) {}
  async confirmSendingOnly() {
    this.keyChecks += 1;
    return this.keyCheck;
  }
  async send(payload: { to: string[]; headers?: Record<string, string> }, key: string) {
    this.sent.push({ to: payload.to, key, headers: payload.headers });
    return this.results.shift() ?? { kind: "accepted" as const, messageId: "m-1", httpStatus: 200, usage: null };
  }
}

class FakeUsage implements UsageReader {
  reads = 0;
  constructor(private readonly usage: { dailyUsed: number; monthlyUsed: number } | null = { dailyUsed: 5, monthlyUsed: 50 }, private readonly code = "ok") {}
  async readUsage(): Promise<UsageReadResult> {
    this.reads += 1;
    return this.usage
      ? {
          code: "ok",
          httpStatus: 200,
          usage: { ...this.usage, dailyLimit: 100, monthlyLimit: 3000, dailyResetsAt: new Date(), monthlyResetsAt: new Date() },
        }
      : { code: this.code, httpStatus: 401, usage: null };
  }
}

const directory = {
  async lookup(userId: string) {
    if (userId === "u9") return null;
    return { email: `${userId}@example.test`, emailConfirmed: true };
  },
};

const composer: Composer = async () => ({
  kind: "occasion_reminder",
  subject: "Your GiftPerch week\r\nBcc: someone@example.test",
  preheader: "p",
  eyebrow: "Occasion reminder",
  heading: "h",
  paragraphs: ["x"],
});

const baseLive = (store: FakeStore, sender: FakeSender, overrides: Record<string, unknown> = {}, usageReader: FakeUsage = new FakeUsage()) =>
  runLive({
    config: liveConfig(),
    liveRequested: true,
    nodeEnv: "test",
    store,
    sender,
    usageReader,
    directory,
    composers: { occasion_reminder: composer },
    kinds: ["occasion_reminder"],
    maxSends: 40,
    ...overrides,
  });

test("live run refuses without every safety layer and touches nothing", async () => {
  const store = new FakeStore();
  const sender = new FakeSender();
  const usage = new FakeUsage();
  for (const overrides of [
    { liveRequested: false },
    { config: liveConfig({ mode: "off" }) },
    { config: liveConfig({ apiKey: null }) },
    { config: liveConfig({ usageApiKey: null }) },
    { config: liveConfig({ usageApiKey: KEY }) },
    { composers: {} },
    // The retired kinds can't be requested, even alongside a supported one.
    { kinds: ["occasion_reminder", "weekly_digest"] as unknown as NotificationKind[] },
    { kinds: ["affiliate_report"] as unknown as NotificationKind[] },
  ]) {
    const report = await baseLive(store, sender, overrides, usage);
    assert.equal(report.outcome, "refused");
  }
  assert.equal(store.runs.length, 0);
  assert.equal(store.claimCalls, 0);
  assert.equal(sender.sent.length + sender.keyChecks + usage.reads, 0);
});

test("a sending key that isn't sending-only (e.g. the full-access key) is refused before anything happens", async () => {
  for (const [check, reason] of [["not_restricted", "send_key_not_sending_only"], ["check_failed", "send_key_check_failed"]] as const) {
    const store = new FakeStore();
    store.claims = [claim(1)];
    const sender = new FakeSender([], check);
    const usage = new FakeUsage();
    const report = await baseLive(store, sender, {}, usage);
    assert.equal(report.outcome, "refused");
    assert.equal(report.stopReason, reason);
    assert.equal(sender.sent.length, 0);
    assert.equal(store.runs.length + store.claimCalls + usage.reads, 0);
  }
});

test("live run sends with idempotency key and unsubscribe headers, strips header injection", async () => {
  const store = new FakeStore();
  store.claims = [claim(1)];
  const sender = new FakeSender();
  const report = await baseLive(store, sender);
  assert.equal(report.counts.sent, 1);
  assert.equal(sender.sent[0].key, `giftperch-notification-${claim(1).deliveryId}`);
  assert.match(sender.sent[0].headers?.["List-Unsubscribe"] ?? "", /^<https:\/\/www\.giftperch\.com\/api\/notifications\/unsubscribe\?token=[A-Za-z0-9_-]{43}>$/);
  assert.equal(sender.sent[0].headers?.["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.ok(!JSON.stringify(sender.sent[0].headers).includes("u1@"));
  assert.equal(store.runs[0].outcome, "completed");
});

test("missing provider usage stops the run before any send (fail closed)", async () => {
  const store = new FakeStore();
  store.claims = [claim(1), claim(2)];
  store.reservations = [{ decision: "usage_missing", attemptNumber: null, attemptId: null, reservedAt: null, dailyRemaining: 0, monthlyRemaining: 0 }];
  const sender = new FakeSender();
  const report = await baseLive(store, sender, {}, new FakeUsage(null, "unauthorized"));
  assert.equal(sender.sent.length, 0);
  assert.equal(report.outcome, "stopped");
  assert.equal(report.stopReason, "usage_missing");
  assert.equal(report.counts.usage_unavailable_unauthorized, 1);
  assert.equal(store.usages[0], null);
  assert.equal(store.claimCalls, 1);
});

test("the usage reading passed to the reservation carries the provider's limits", async () => {
  const store = new FakeStore();
  store.claims = [claim(1)];
  await baseLive(store, new FakeSender(), {}, new FakeUsage({ dailyUsed: 7, monthlyUsed: 70 }));
  const passed = store.usages[0] as { dailyUsed: number; monthlyUsed: number; dailyLimit: number; monthlyLimit: number; observedAt: Date };
  assert.deepEqual(
    { d: passed.dailyUsed, m: passed.monthlyUsed, dl: passed.dailyLimit, ml: passed.monthlyLimit },
    { d: 7, m: 70, dl: 100, ml: 3000 },
  );
  assert.ok(passed.observedAt instanceof Date);
});

test("quota and kill-switch decisions stop the run; consent revocation only skips", async () => {
  for (const decision of [
    "daily_quota",
    "monthly_quota",
    "disabled",
    "usage_regressed",
    "usage_limit_mismatch",
    "awaiting_provider_count",
    "usage_below_ledger",
    "usage_stale",
  ] as const) {
    const store = new FakeStore();
    store.claims = [claim(1), claim(2)];
    store.reservations = [{ decision, attemptNumber: null, attemptId: null, reservedAt: null, dailyRemaining: 0, monthlyRemaining: 0 }];
    const sender = new FakeSender();
    const report = await baseLive(store, sender);
    assert.equal(report.stopReason, decision);
    assert.equal(sender.sent.length, 0);
  }
  const store = new FakeStore();
  store.claims = [claim(1), claim(2)];
  store.reservations = [{ decision: "consent_revoked", attemptNumber: null, attemptId: null, reservedAt: null, dailyRemaining: 5, monthlyRemaining: 5 }];
  const sender = new FakeSender();
  const report = await baseLive(store, sender);
  assert.equal(report.counts.not_sent_consent_revoked, 1);
  assert.equal(sender.sent.length, 1);
});

test("a reminder another worker already sent for the same occasion is skipped, and the run goes on", async () => {
  // notification_reserve_send returns recently_reminded when an overlapping run already reserved a
  // reminder for the same occasion (e.g. after a date edit): no email, no stop.
  const store = new FakeStore();
  store.claims = [claim(1), claim(2)];
  store.reservations = [{ decision: "recently_reminded", attemptNumber: null, attemptId: null, reservedAt: null, dailyRemaining: 5, monthlyRemaining: 5 }];
  const sender = new FakeSender();
  const report = await baseLive(store, sender);
  assert.equal(report.counts.not_sent_recently_reminded, 1);
  assert.equal(report.stopReason, null);
  assert.equal(sender.sent.length, 1, "only the second claim is sent");
});

test("provider quota exhaustion or a bad key stops the run after recording the attempt", async () => {
  for (const result of [
    { kind: "rejected_retryable", code: "daily_quota_exceeded", httpStatus: 429, retryAfterSeconds: 3600, stopRun: true, usage: null },
    { kind: "rejected_retryable", code: "restricted_api_key", httpStatus: 401, retryAfterSeconds: 3600, stopRun: true, usage: null },
  ] as SendResult[]) {
    const store = new FakeStore();
    store.claims = [claim(1), claim(2)];
    const sender = new FakeSender([result]);
    const report = await baseLive(store, sender);
    assert.equal(report.outcome, "stopped");
    assert.equal(sender.sent.length, 1);
    assert.equal(store.recorded[0].result.kind, "rejected_retryable");
  }
});

test("ambiguous results are recorded as ambiguous; the run continues", async () => {
  const store = new FakeStore();
  store.claims = [claim(1), claim(2)];
  const sender = new FakeSender([{ kind: "ambiguous", code: "timeout", httpStatus: null, usage: null }]);
  const report = await baseLive(store, sender);
  assert.equal(store.recorded[0].result.kind, "ambiguous");
  assert.equal(report.counts.sent, 1);
});

test("unknown recipients are skipped, not sent", async () => {
  const store = new FakeStore();
  store.claims = [claim(9)];
  const sender = new FakeSender();
  await baseLive(store, sender);
  assert.deepEqual(store.released.map((r) => r.skipReason), ["recipient_unavailable"]);
  assert.equal(sender.sent.length, 0);
});

test("a run never makes more than 40 send requests", async () => {
  const store = new FakeStore();
  store.claims = Array.from({ length: 60 }, (_, i) => ({ ...claim(1), deliveryId: `6f1c2c4e-1f53-4b5e-9a7a-${String(i).padStart(12, "0")}` }));
  const sender = new FakeSender();
  const report = await baseLive(store, sender, { maxSends: 500 });
  assert.equal(sender.sent.length, 40);
  assert.equal(report.stopReason, "max_sends_per_run");
});

test("dry run reports without claiming, reserving or sending", async () => {
  const store = new FakeStore();
  const usage = new FakeUsage();
  const report = await runDry({ store, usageReader: usage, kinds: ["occasion_reminder"], recordRun: true });
  assert.equal(store.claimCalls + store.reserveCalls, 0);
  assert.equal(usage.reads, 1);
  assert.equal(report.counts.usage_source_provider_usage_endpoint, 1);
  assert.equal(report.mode, "dry_run");
  assert.equal(report.wouldSendAtMost, 0); // switches are off
  assert.equal(store.runs[0].mode, "dry_run");
  const noUsage = await runDry({ store, usageReader: null, kinds: ["occasion_reminder"] });
  assert.equal(noUsage.stopReason, "usage_missing");
  assert.equal(noUsage.wouldSendAtMost, 0);
});

// ---------------------------------------------------------------------------
// Controlled-test delivery scope (notification_controls.delivery_scope)
// ---------------------------------------------------------------------------

test("controlled test: an empty allow-list or an unreadable scope refuses before anything happens", async () => {
  for (const [scope, reason] of [
    [{ mode: "test_only", userIds: new Set<string>() }, "test_scope_empty"],
    [{ mode: "unknown" }, "delivery_scope_unknown"],
  ] as const) {
    const store = new FakeStore();
    store.scope = scope;
    store.claims = [claim(1)];
    const sender = new FakeSender();
    const report = await baseLive(store, sender);
    assert.equal(report.outcome, "refused");
    assert.equal(report.stopReason, reason);
    assert.equal(store.runs.length + store.claimCalls + store.reserveCalls + sender.sent.length, 0);
  }
});

test("controlled test: only allow-listed accounts are delivered, and the run is marked as a controlled test", async () => {
  const store = new FakeStore();
  store.scope = { mode: "test_only", userIds: new Set(["u1"]) };
  store.claims = [claim(1)];
  const sender = new FakeSender();
  const report = await baseLive(store, sender);
  assert.equal(sender.sent.length, 1);
  assert.equal(report.counts.delivery_scope_test_only, 1);
  assert.deepEqual(report.scope, { mode: "test_only", testAccounts: 1 });
  assert.ok(!JSON.stringify(report).includes("u1"), "the report never carries test account ids");
});

test("controlled test: a claim outside the allow-list is handed back unchanged (not skipped) and stops the run", async () => {
  const store = new FakeStore();
  store.scope = { mode: "test_only", userIds: new Set(["u1"]) };
  store.claims = [claim(2), claim(1)];
  const sender = new FakeSender();
  const report = await baseLive(store, sender);
  assert.equal(sender.sent.length, 0);
  assert.equal(store.reserveCalls, 0);
  assert.equal(report.stopReason, "not_in_test_scope");
  assert.deepEqual(store.released, [{}], "released without a skip reason, so the reminder isn't suppressed");
});

test("controlled test: the database's not_in_test_scope reservation decision stops the run", async () => {
  const store = new FakeStore();
  store.scope = { mode: "test_only", userIds: new Set(["u1", "u2"]) };
  store.claims = [claim(1), claim(2)];
  store.reservations = [{ decision: "not_in_test_scope", attemptNumber: null, attemptId: null, reservedAt: null, dailyRemaining: 5, monthlyRemaining: 5 }];
  const sender = new FakeSender();
  const report = await baseLive(store, sender);
  assert.equal(sender.sent.length, 0);
  assert.equal(report.stopReason, "not_in_test_scope");
});

test("controlled test: a dry run with an empty allow-list would send nothing", async () => {
  const store = new FakeStore();
  store.scope = { mode: "test_only", userIds: new Set() };
  const report = await runDry({ store, usageReader: new FakeUsage(), kinds: ["occasion_reminder"] });
  assert.equal(report.wouldSendAtMost, 0);
  assert.equal(report.counts.delivery_scope_test_only, 1);
  assert.deepEqual(report.scope, { mode: "test_only", testAccounts: 0 });
});

test("controlled test: a restricted dry run also previews (read-only) what normal delivery would queue", async () => {
  const store = new FakeStore();
  store.scope = { mode: "test_only", userIds: new Set(["u-test"]) };
  const calls: { write: boolean; scope?: string }[] = [];
  const producer = async ({ write, scope }: { write: boolean; scope?: { mode: string } }) => {
    calls.push({ write, scope: scope?.mode });
    return scope?.mode === "all" ? { due: 3 } : { due: 1 };
  };
  const report = await runDry({
    store, usageReader: new FakeUsage(), kinds: ["occasion_reminder"], producers: { occasion_reminder: producer },
  });
  assert.deepEqual(calls, [{ write: false, scope: "test_only" }, { write: false, scope: "all" }]);
  assert.equal(report.counts.would_queue_occasion_reminder_due, 1);
  assert.equal(report.counts.if_scope_all_would_queue_occasion_reminder_due, 3);

  store.scope = { mode: "all" };
  calls.length = 0;
  const normal = await runDry({
    store, usageReader: new FakeUsage(), kinds: ["occasion_reminder"], producers: { occasion_reminder: producer },
  });
  assert.equal(calls.length, 1);
  assert.equal(normal.counts.if_scope_all_would_queue_occasion_reminder_due, undefined);
});

test("a delivery queued with a different unsubscribe secret is never sent with a dead unsubscribe link", async () => {
  const store = new FakeStore();
  store.queuedWithSecret = "t".repeat(40); // e.g. the secret was rotated while this reminder was queued
  store.claims = [claim(1), claim(2)];
  const sender = new FakeSender();
  const report = await baseLive(store, sender);
  assert.equal(sender.sent.length, 0);
  assert.equal(store.reserveCalls, 0, "stopped before reserving any quota");
  assert.equal(report.stopReason, "unsubscribe_secret_mismatch");
  assert.deepEqual(store.released, [{ errorCode: "unsubscribe_secret_mismatch", delaySeconds: 3600 }], "handed back, not skipped");
});
