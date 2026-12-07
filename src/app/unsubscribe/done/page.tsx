import Link from "next/link";
import { isNotificationKind } from "@/server/notifications/config";
import { KIND_LABELS } from "@/server/notifications/emailLayout";

export const dynamic = "force-dynamic";

const CARD = "mx-auto max-w-md space-y-4 rounded-3xl border border-gp-evergreen/20 bg-white/90 p-8 text-center shadow-sm";

export default async function UnsubscribeDonePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const result = params.result;
  const kind = params.kind;

  let heading = "Something went wrong";
  let message = "We couldn't update your email preferences just now. Please try again in a few minutes.";
  if (result === "unsubscribed") {
    heading = "You're unsubscribed";
    message =
      params.scope === "all"
        ? "You won't receive any optional GiftPerch emails."
        : `You won't receive ${isNotificationKind(kind) ? KIND_LABELS[kind].name : "these emails"} anymore.`;
  } else if (result === "expired") {
    heading = "Link expired";
    message = "This unsubscribe link has expired.";
  } else if (result === "busy") {
    heading = "Please try again shortly";
    message = "We've received several requests for this link. Please wait a few minutes and try again.";
  } else if (result === "invalid") {
    heading = "Link not valid";
    message = "This unsubscribe link isn't valid.";
  }

  return (
    <section className={CARD}>
      <p className="text-sm uppercase tracking-wide text-gp-evergreen/60">Email preferences</p>
      <h1 className="text-3xl font-semibold text-gp-evergreen">{heading}</h1>
      <p role="status" className="text-sm text-gp-evergreen/80">{message}</p>
      <p className="text-sm text-gp-evergreen/70">
        Account and security emails are always sent. Manage optional emails any time in your{" "}
        <Link href="/settings#notifications" className="font-semibold underline underline-offset-4">
          GiftPerch settings
        </Link>
        .
      </p>
    </section>
  );
}
