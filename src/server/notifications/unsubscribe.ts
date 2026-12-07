import type { SupabaseClient } from "@supabase/supabase-js";
import { isNotificationKind, type NotificationKind } from "./config";
import { hashUnsubscribeToken, isWellFormedUnsubscribeToken } from "./unsubscribeToken";

export type UnsubscribeLookup =
  | { status: "valid"; kind: NotificationKind }
  | { status: "invalid" | "expired" };

export type UnsubscribeScope = "kind" | "all";

export type UnsubscribeOutcome =
  | { status: "unsubscribed"; kind: NotificationKind; scope: UnsubscribeScope }
  | { status: "invalid" | "expired" };

type Row = { status?: string; kind?: string | null } | null;

function normalize(row: Row): UnsubscribeLookup {
  if (row?.status === "valid" && isNotificationKind(row.kind)) return { status: "valid", kind: row.kind };
  return { status: row?.status === "expired" ? "expired" : "invalid" };
}

/** Read-only. Never reveals who the token belongs to. */
export async function lookupUnsubscribeToken(db: SupabaseClient, token: unknown): Promise<UnsubscribeLookup> {
  if (!isWellFormedUnsubscribeToken(token)) return { status: "invalid" };
  const { data, error } = await db.rpc("notification_unsubscribe_lookup", { p_token_hash: hashUnsubscribeToken(token) });
  if (error) throw new Error(`unsubscribe lookup failed (${error.code ?? "unknown"})`);
  return normalize((Array.isArray(data) ? data[0] : data) as Row);
}

/** Turns off optional notifications only. Idempotent. */
export async function applyUnsubscribe(
  db: SupabaseClient,
  token: unknown,
  scope: UnsubscribeScope,
): Promise<UnsubscribeOutcome> {
  if (!isWellFormedUnsubscribeToken(token)) return { status: "invalid" };
  const { data, error } = await db.rpc("notification_unsubscribe", {
    p_token_hash: hashUnsubscribeToken(token),
    p_scope: scope,
  });
  if (error) throw new Error(`unsubscribe failed (${error.code ?? "unknown"})`);
  const row = (Array.isArray(data) ? data[0] : data) as Row;
  if (row?.status === "unsubscribed" && isNotificationKind(row.kind)) {
    return { status: "unsubscribed", kind: row.kind, scope };
  }
  return { status: row?.status === "expired" ? "expired" : "invalid" };
}
