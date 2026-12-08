#!/usr/bin/env node
/**
 * Turns the notification worker's JSON output (scripts/run-notifications.ts) into a short Markdown
 * summary for a GitHub Actions run page.
 *
 *   node scripts/notification-run-summary.mjs <worker-output-file>
 *
 * The repository is public, so its Actions logs and summaries are public too. Only counts, switch
 * states, quota numbers and reason codes pass through. Free text (error messages) is shortened and
 * scrubbed of anything that looks like an email address, id, URL or key. The worker's raw output is
 * never printed. This script always exits 0: the worker step's own exit status reports failure.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const KEY = /^[a-z0-9_]{1,80}$/i;
const CODE = /^[a-z0-9_.:-]{1,80}$/i;

const isNum = (value) => typeof value === "number" && Number.isFinite(value);
const code = (value) => (value == null ? "none" : typeof value === "string" && CODE.test(value) ? value : "(redacted)");
const cell = (value) =>
  value == null ? "—" : typeof value === "boolean" ? (value ? "yes" : "no") : isNum(value) ? String(value) : code(value);

/** Error text from the worker is already code-like; this is a second line of defence. */
export function scrub(message) {
  return String(message ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/[^\s@]+@[^\s@]+/g, "[email]")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "[id]")
    .replace(/\b(re|sb|sk|eyJ)[A-Za-z0-9_.-]{8,}/g, "[key]")
    .replace(/[A-Za-z0-9+/=_-]{32,}/g, "[redacted]")
    .replace(/[|`<>*_[\]\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

export function parse(text) {
  const events = [];
  let unparsed = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line);
      if (value && typeof value === "object" && typeof value.event === "string") events.push(value);
      else unparsed += 1;
    } catch {
      unparsed += 1;
    }
  }
  return { events, unparsed };
}

export function summarize(text) {
  const { events, unparsed } = parse(text);
  const report = events.find((e) => e.event === "dry_run" || e.event === "live_run");
  const out = [];
  const scope = report?.scope?.mode;
  const mode =
    report?.event === "live_run"
      ? scope === "test_only"
        ? "CONTROLLED TEST (allow-listed test accounts only)"
        : scope === "all"
          ? "Live run (all opted-in users)"
          : "Live run"
      : report
        ? "Dry run (cannot send)"
        : "Notification worker";
  out.push(`## Occasion reminders: ${mode}`, "");

  if (!report) {
    out.push("**No report was produced.** The worker stopped before finishing; see the errors below.", "");
  } else {
    out.push("| | |", "|---|---|");
    out.push(`| Outcome | ${cell(report.outcome)} |`);
    out.push(`| Stop reason | ${cell(report.stopReason)} |`);
    if (report.scope && typeof report.scope === "object") {
      const accounts = isNum(report.scope.testAccounts) ? `, ${report.scope.testAccounts} allow-listed test account(s)` : "";
      const label =
        report.scope.mode === "test_only" ? `test accounts only${accounts}` : report.scope.mode === "all" ? "all opted-in users" : "unknown (nothing can be sent)";
      out.push(`| Delivery scope | ${label} |`);
    }
    if (report.switches && typeof report.switches === "object") {
      for (const [key, value] of Object.entries(report.switches)) {
        if (KEY.test(key)) out.push(`| Switch \`${key}\` | ${value === true ? "on" : "off"} |`);
      }
    }
    if (report.usage) {
      out.push(`| Provider usage today / this month | ${cell(report.usage.dailyUsed)} / ${cell(report.usage.monthlyUsed)} |`);
    } else {
      out.push("| Provider usage | not read |");
    }
    if (isNum(report.wouldSendAtMost)) out.push(`| Would send at most (this run) | ${report.wouldSendAtMost} |`);
    if (report.event === "live_run") out.push(`| Sent | ${cell(report.counts?.sent ?? 0)} |`);
    if (Array.isArray(report.usageKeyProblems) && report.usageKeyProblems.length) {
      out.push(`| Usage key problems | ${report.usageKeyProblems.map(code).join(", ")} |`);
    }
    out.push("");

    if (report.quota && typeof report.quota === "object") {
      const rows = Object.entries(report.quota).filter(
        ([key, value]) => KEY.test(key) && (isNum(value) || typeof value === "boolean" || value === null || typeof value === "string"),
      );
      if (rows.length) {
        out.push("<details><summary>Quota</summary>", "", "| Field | Value |", "|---|---|");
        for (const [key, value] of rows) out.push(`| ${key} | ${cell(value)} |`);
        out.push("", "</details>", "");
      }
    }

    if (Array.isArray(report.due) && report.due.length) {
      out.push("**Queued deliveries (ledger)**", "", "| Kind | Status | Consent | Kind enabled | Deliveries |", "|---|---|---|---|---|");
      for (const row of report.due) {
        out.push(`| ${code(row.kind)} | ${code(row.status)} | ${cell(row.consent === true)} | ${cell(row.kindEnabled === true)} | ${cell(Number(row.deliveries))} |`);
      }
      out.push("");
    }

    const counts = Object.entries(report.counts ?? {}).filter(([key, value]) => KEY.test(key) && isNum(value));
    if (counts.length) {
      counts.sort(([a], [b]) => a.localeCompare(b));
      out.push("**Counts**", "", "| Counter | Count |", "|---|---|");
      for (const [key, value] of counts) out.push(`| ${key} | ${value} |`);
      out.push("");
    } else {
      out.push("_No counters: nothing was due, queued or skipped._", "");
    }
  }

  const refusals = events.filter((e) => e.event === "refused").map((e) => code(e.reason));
  if (refusals.length) out.push(`**Refused:** ${refusals.join(", ")}`, "");
  const errors = events
    .filter((e) => e.event === "error" || e.event === "worker_error" || e.event === "finish_run_failed")
    .map((e) => `${code(e.event)}: ${scrub(e.message) || "(no message)"}`);
  if (errors.length) out.push("**Errors**", "", ...errors.map((e) => `- ${e}`), "");
  if (unparsed) out.push(`_${unparsed} line(s) of non-JSON output were not shown._`, "");
  out.push("_Counts and codes only: no names, email addresses or occasion details are shown._");
  return out.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let text = "";
  try {
    text = readFileSync(process.argv[2], "utf8");
  } catch {
    text = "";
  }
  console.log(summarize(text));
}
