"use client";

import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import { useSupabaseSession } from "@/lib/hooks/useSupabaseSession";
import { getSupabaseBrowserClient } from "@/lib/supabaseClient";

type Metrics = {
  users: number;
  registeredUserEmails: string[];
  recipientProfiles: number;
  giftSuggestions: number;
};

/**
 * Admin-only dashboard card. Whether the user is an administrator is decided by
 * the server (/api/admin/metrics answers 403 to everyone else); the browser
 * keeps no list of administrators and renders nothing unless the server
 * returned metrics.
 */
export function AdminMetrics() {
  const { user, status } = useSupabaseSession();
  const supabase = useMemo(() => getSupabaseBrowserClient(), []);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authorized, setAuthorized] = useState(false);

  useEffect(() => {
    const load = async () => {
      setAuthorized(false);
      setMetrics(null);
      if (status !== "authenticated" || !user?.id) return;

      try {
        setError(null);

        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        if (!token) return;

        const res = await fetch("/api/admin/metrics", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });

        // Not an administrator (or signed out): show nothing at all.
        if (res.status === 401 || res.status === 403) return;
        setAuthorized(true);
        setLoading(true);

        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || "Failed to load metrics");
        }

        const json = (await res.json()) as Metrics;
        setMetrics(json);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to load metrics";
        setError(message);
      } finally {
        setLoading(false);
      }
    };

    void load();
  }, [status, user?.id, supabase]);

  if (status !== "authenticated" || !authorized) return null;

  return (
    <section className="gp-card-soft border border-gp-evergreen/15 bg-white/90 shadow-sm">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-gp-evergreen/60">
            Admin analytics
          </p>
          <h2 className="text-lg font-semibold text-gp-evergreen">GiftPerch metrics</h2>
        </div>
        <Image
          src="/giftperch_favicon.png"
          alt="GiftPerch"
          width={32}
          height={32}
          className="h-8 w-8 rounded-full border border-gp-evergreen/10 bg-gp-cream object-cover"
        />
      </div>

      {loading ? (
        <p className="text-sm text-gp-evergreen/70">Loading metrics...</p>
      ) : error ? (
        <p className="text-sm text-red-700">{error}</p>
      ) : metrics ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Stat label="Registered users" value={metrics.users} />
            <Stat label="Recipient profiles" value={metrics.recipientProfiles} />
            <Stat label="Gift suggestions Runs" value={metrics.giftSuggestions} />
          </div>
          <RegisteredUserEmails emails={metrics.registeredUserEmails} />
        </div>
      ) : null}
    </section>
  );
}

function RegisteredUserEmails({ emails }: { emails: string[] }) {
  return (
    <div className="rounded-2xl border border-gp-evergreen/10 bg-white/80 p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs uppercase tracking-wide text-gp-evergreen/60">
            Registered user emails
          </p>
          <p className="text-[11px] text-gp-evergreen/60">
            Newest signups appear first.
          </p>
        </div>
        <span className="rounded-full bg-gp-cream px-3 py-1 text-xs font-semibold text-gp-evergreen">
          {emails.length}
        </span>
      </div>

      {emails.length ? (
        <ul className="mt-3 max-h-56 space-y-2 overflow-y-auto pr-1">
          {emails.map((email, index) => (
            <li
              key={`${email}-${index}`}
              className="break-all rounded-xl border border-gp-evergreen/10 bg-gp-cream/70 px-3 py-2 text-sm text-gp-evergreen"
            >
              {email}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-gp-evergreen/70">
          No registered user emails found.
        </p>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-gp-evergreen/10 bg-gp-cream/80 p-4 shadow-sm">
      <p className="text-xs uppercase tracking-wide text-gp-evergreen/60">{label}</p>
      <p className="text-2xl font-semibold text-gp-evergreen">{value}</p>
      <p className="text-[11px] text-gp-evergreen/60">Updated live from Supabase</p>
    </div>
  );
}
