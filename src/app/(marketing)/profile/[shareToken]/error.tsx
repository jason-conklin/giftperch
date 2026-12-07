"use client";

import Link from "next/link";

export default function SharedGiftProfileError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <section className="gp-ed-page">
      <div className="gp-ed-hero">
        <div className="gp-site-container space-y-6 py-24 sm:py-32">
          <p className="gp-ed-eyebrow gp-ed-eyebrow--rule">Shared gift profile</p>
          <h1 className="gp-ed-display gp-ed-display--article max-w-3xl text-gp-evergreen">
            We couldn’t load this gift profile right now.
          </h1>
          <p className="max-w-xl text-lg leading-relaxed text-gp-evergreen/75">
            This is usually temporary. Please try again in a moment.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => reset()}
              className="gp-btn gp-btn--primary gp-btn--md"
            >
              Try again
            </button>
            <Link href="/" className="gp-btn gp-btn--secondary gp-btn--md">
              Go to GiftPerch home
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
