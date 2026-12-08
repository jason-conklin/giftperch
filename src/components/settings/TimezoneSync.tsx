"use client";

import { useEffect } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabaseClient";
import { detectBrowserTimeZone } from "@/lib/timezone";

const storageKey = (userId: string) => `gp_tz_sync:${userId}`;
const retryKey = (userId: string) => `gp_tz_sync_retry:${userId}`;

/** How long to wait after a temporary failure (rate limit, expired session, server error, offline). */
const DEFAULT_RETRY_MS = 15 * 60 * 1000;
const MAX_RETRY_MS = 60 * 60 * 1000;

function readSession(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string | null) {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, value);
  } catch {
    // No storage: still at most one request per page load.
  }
}

/** Retry-After in seconds, bounded; the default when absent or unreadable. */
function retryDelayMs(response: Response | null): number {
  const seconds = Number(response?.headers.get("Retry-After"));
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_RETRY_MS;
  return Math.min(Math.max(seconds * 1000, 60 * 1000), MAX_RETRY_MS);
}

/**
 * Keeps the occasion reminder timezone current for signed-in people (e.g. after a move), using
 * only the browser's own timezone setting. The server stores it only for people who opted in to
 * reminders and haven't picked a timezone by hand. Renders nothing.
 *
 * A definitive answer (stored, nothing to change, or an invalid zone) settles the zone for this
 * browser session. A temporary failure (rate limit, expired session, server error, network) never
 * does: it backs off (Retry-After, else 15 minutes) and tries again on a later page load, so it
 * can't permanently stop someone getting a valid timezone. Settings also saves the zone directly.
 */
export function TimezoneSync({ userId }: { userId: string | null | undefined }) {
  useEffect(() => {
    if (!userId) return;
    const zone = detectBrowserTimeZone();
    if (!zone) return;
    if (readSession(storageKey(userId)) === zone) return;
    const retryAt = Number(readSession(retryKey(userId)));
    if (Number.isFinite(retryAt) && retryAt > Date.now()) return;
    let cancelled = false;
    const sync = async () => {
      const { data } = await getSupabaseBrowserClient().auth.getSession();
      const token = data.session?.access_token;
      if (!token || cancelled) return;
      const response = await fetch("/api/settings/timezone", {
        method: "POST",
        cache: "no-store",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ timezone: zone }),
      }).catch(() => null);
      if (cancelled) return;
      if (response && (response.ok || response.status === 400)) {
        // Definitive: settled for this session (a 400 means the zone itself is unusable).
        writeSession(storageKey(userId), zone);
        writeSession(retryKey(userId), null);
      } else {
        // Temporary (429, 401, 5xx, offline): back off, then try again on a later page load.
        writeSession(retryKey(userId), String(Date.now() + retryDelayMs(response)));
      }
    };
    // Off the critical path: after the page has settled.
    const timer = window.setTimeout(() => void sync(), 3000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [userId]);
  return null;
}
