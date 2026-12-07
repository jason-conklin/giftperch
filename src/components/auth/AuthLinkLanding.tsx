"use client";

import { useEffect, useMemo, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useSupabaseSession } from "@/lib/hooks/useSupabaseSession";
import { getInitialAuthRedirect } from "@/lib/supabaseClient";
import { destinationAfterAuthLink } from "@/lib/authRedirect";

/**
 * Supabase sends an email link to the project's Site URL (the marketing home
 * page) when no redirect was requested or the requested one isn't allowlisted.
 * This moves people who arrive *from an auth link* on the home page into the app:
 * signup confirmations and magic links to the dashboard, recovery links to the
 * reset page, failed links to the sign-in page with an explanation.
 *
 * Ordinary visits are untouched: signed-in people can still browse the
 * marketing pages. It acts at most once per page load.
 */
export function AuthLinkLanding() {
  const pathname = usePathname();
  const router = useRouter();
  const { status } = useSupabaseSession();
  const arrival = useMemo(() => getInitialAuthRedirect(), []);
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current || pathname !== "/") return;
    if (arrival.errorCode) {
      handled.current = true;
      // The sign-in page explains the failure from the same captured arrival.
      router.replace("/auth/login");
      return;
    }
    if (!arrival.hasSession || status !== "authenticated") return;
    handled.current = true;
    router.replace(destinationAfterAuthLink(arrival.type, null));
  }, [arrival, pathname, router, status]);

  return null;
}
