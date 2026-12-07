import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Gift profile unavailable - GiftPerch",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function SharedGiftProfileUnavailable() {
  return (
    <section className="gp-ed-page">
      <div className="gp-ed-hero">
        <div className="gp-site-container space-y-6 py-24 sm:py-32">
          <p className="gp-ed-eyebrow gp-ed-eyebrow--rule">Shared gift profile</p>
          <h1 className="gp-ed-display gp-ed-display--article max-w-3xl text-gp-evergreen">
            This gift profile is no longer available.
          </h1>
          <p className="max-w-xl text-lg leading-relaxed text-gp-evergreen/75">
            The link may have changed, or the person who shared it may have
            turned off sharing. Ask them for a new link.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Link href="/" className="gp-btn gp-btn--primary gp-btn--md">
              Go to GiftPerch home
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
