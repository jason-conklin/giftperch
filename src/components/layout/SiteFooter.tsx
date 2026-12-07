"use client";

import Link from "next/link";

export function SiteFooter() {
  const year = new Date().getFullYear();

  return (
    <footer className="mt-6 rounded-3xl border border-gp-evergreen/15 bg-white/80 px-6 py-4 text-sm text-gp-evergreen/70">
      <div className="flex flex-col gap-2 text-center sm:flex-row sm:items-center sm:justify-between">
        <p>&copy; {year} GiftPerch. All rights reserved.</p>
        <div className="flex flex-wrap justify-center gap-4 text-xs uppercase tracking-wide">
          <Link href="/privacy" className="hover:text-gp-evergreen">
            Privacy
          </Link>
          <Link href="/terms" className="hover:text-gp-evergreen">
            Terms
          </Link>
          <Link href="/contact" className="hover:text-gp-evergreen">
            Contact
          </Link>
        </div>
      </div>
      <p className="mt-2 text-center text-xs text-gp-evergreen/70">
        Some links on GiftPerch are affiliate links, and GiftPerch may earn a
        commission on qualifying purchases.
      </p>
      <p className="mt-2 text-center text-xs text-gp-evergreen/70">
        As an Amazon Associate, I earn from qualifying purchases.
      </p>
      {/* TODO: Replace placeholder links with actual routes/policies. */}
    </footer>
  );
}
