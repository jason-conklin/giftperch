import { createHash, createHmac } from "node:crypto";

/**
 * Unsubscribe tokens.
 *
 * - token = base64url(HMAC-SHA256(secret, "giftperch-unsubscribe:v1:" + deliveryId)): 43 opaque
 *   characters with no email address, user id or kind in them. Deterministic per delivery, so a
 *   retried send renders an identical email (required for Resend idempotency).
 * - The database stores only SHA-256(token). A leaked database row can't be turned into a working
 *   link, and the web app needs no secret: it hashes what it receives and looks it up.
 * - Each token is tied to one delivery, so it can only turn off that delivery's user's optional
 *   notifications, and it stops working at unsubscribe_expires_at.
 */

export const UNSUBSCRIBE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const UNSUBSCRIBE_TOKEN_TTL_DAYS = 365;

export function createUnsubscribeToken(secret: string, deliveryId: string): string {
  if (!secret || secret.length < 32) throw new Error("unsubscribe secret missing or too short");
  if (!/^[0-9a-f-]{36}$/i.test(deliveryId)) throw new Error("invalid delivery id");
  return createHmac("sha256", secret)
    .update(`giftperch-unsubscribe:v1:${deliveryId.toLowerCase()}`)
    .digest("base64url");
}

export function isWellFormedUnsubscribeToken(value: unknown): value is string {
  return typeof value === "string" && UNSUBSCRIBE_TOKEN_PATTERN.test(value);
}

export function hashUnsubscribeToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** The one-click endpoint, for the List-Unsubscribe header (RFC 8058: POST, no sign-in). */
export function oneClickUnsubscribeUrl(siteUrl: string, token: string) {
  return `${siteUrl}/api/notifications/unsubscribe?token=${encodeURIComponent(token)}`;
}

/** The human page linked from the email footer. Opening it changes nothing. */
export function unsubscribePageUrl(siteUrl: string, token: string) {
  return `${siteUrl}/unsubscribe?token=${encodeURIComponent(token)}`;
}
