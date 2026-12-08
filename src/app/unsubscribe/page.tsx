import Link from "next/link";
import { getSupabaseServerClient } from "@/lib/supabaseServer";
import { KIND_LABELS } from "@/server/notifications/emailLayout";
import { lookupUnsubscribeToken, type UnsubscribeLookup } from "@/server/notifications/unsubscribe";

// Opening this page changes nothing: unsubscribing takes the button press (a POST), so email
// security scanners that open links can't unsubscribe anyone.
export const dynamic = "force-dynamic";

const CARD = "mx-auto max-w-md space-y-6 rounded-3xl border border-gp-evergreen/20 bg-white/90 p-8 shadow-sm";

export default async function UnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const raw = (await searchParams).token;
  const token = typeof raw === "string" ? raw : null;

  let lookup: UnsubscribeLookup | { status: "error" };
  try {
    lookup = await lookupUnsubscribeToken(getSupabaseServerClient(), token);
  } catch {
    lookup = { status: "error" };
  }

  if (lookup.status !== "valid") {
    const message =
      lookup.status === "expired"
        ? "This unsubscribe link has expired."
        : lookup.status === "error"
          ? "We couldn't check this link just now. Please try again in a few minutes."
          : "This unsubscribe link isn't valid.";
    return (
      <section className={CARD}>
        <div className="space-y-2 text-center">
          <p className="text-sm uppercase tracking-wide text-gp-evergreen/60">Email preferences</p>
          <h1 className="text-3xl font-semibold text-gp-evergreen">Unsubscribe</h1>
          <p className="text-sm text-gp-evergreen/80">{message}</p>
          <p className="text-sm text-gp-evergreen/70">
            You can turn optional emails on or off at any time in your{" "}
            <Link href="/settings#notifications" className="font-semibold underline underline-offset-4">
              GiftPerch settings
            </Link>
            .
          </p>
        </div>
      </section>
    );
  }

  const name = KIND_LABELS[lookup.kind].name;
  return (
    <section className={CARD}>
      <div className="space-y-2 text-center">
        <p className="text-sm uppercase tracking-wide text-gp-evergreen/60">Email preferences</p>
        <h1 className="text-3xl font-semibold text-gp-evergreen">Unsubscribe from {name}?</h1>
        <p className="text-sm text-gp-evergreen/70">
          You won&apos;t need to sign in. You can turn emails back on any time in Settings.
        </p>
      </div>
      <form method="post" action="/api/notifications/unsubscribe" className="space-y-3">
        <input type="hidden" name="token" value={token ?? ""} />
        {/* Occasion reminders are the only optional email, so one button is enough. The API still
            accepts scope "all" (older pages), which also clears the retired digest flags. */}
        <button type="submit" name="scope" value="kind" className="gp-btn gp-btn--primary gp-btn--md w-full">
          Unsubscribe from {name}
        </button>
      </form>
      <p className="text-center text-xs text-gp-evergreen/70">
        Account and security emails, like sign-in links and password resets, are always sent and
        aren&apos;t affected.
      </p>
    </section>
  );
}
