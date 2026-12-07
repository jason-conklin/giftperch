"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useSupabaseSession } from "@/lib/hooks/useSupabaseSession";

const navItems = [
  { label: "Blog", href: "/blog" },
] as const;

const MenuIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
    <path
      d="M4 7h16M4 12h16M4 17h16"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
    />
  </svg>
);

export default function MarketingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const year = new Date().getFullYear();
  const pathname = usePathname();
  const isLandingPage = pathname === "/";
  // Journal and shared gift profile pages render their own full-bleed
  // sections and containers; other public pages keep the centered column.
  const isEditorialPage =
    pathname === "/blog" ||
    pathname.startsWith("/blog/") ||
    pathname.startsWith("/profile/");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  // Shared gift profile pages are often opened by people who already use
  // GiftPerch, so their header reflects the session. The session is only
  // known in the browser: until it resolves, the header keeps the space with
  // an invisible placeholder (identical on the server and the first client
  // render), so there is neither a hydration mismatch nor a Login -> Dashboard
  // flicker. Every other marketing page keeps its static Login / Sign Up.
  const { status: sessionStatus } = useSupabaseSession();
  const isSharedProfilePage = pathname.startsWith("/profile/");
  const headerAuth: "guest" | "member" | "pending" = !isSharedProfilePage
    ? "guest"
    : sessionStatus === "authenticated"
      ? "member"
      : sessionStatus === "unauthenticated"
        ? "guest"
        : "pending";

  const renderNavLink = (
    item: (typeof navItems)[number],
    variant: "desktop" | "mobile" = "desktop",
  ) => {
    const active =
      pathname === item.href || pathname.startsWith(`${item.href}/`);

    const desktopClasses = isLandingPage
      ? active
        ? "text-gp-evergreen font-semibold underline underline-offset-4"
        : "text-gp-evergreen/80 hover:text-gp-evergreen hover:underline underline-offset-4"
      : active
      ? "gp-site-nav-link is-active"
      : "gp-site-nav-link";
    const mobileClasses = isLandingPage
      ? active
        ? "text-gp-evergreen font-semibold"
        : "text-gp-evergreen/80"
      : active
      ? "bg-white/10 text-gp-cream font-semibold"
      : "text-gp-cream/80";

    return (
      <Link
        key={item.href}
        href={item.href}
        aria-current={active ? "page" : undefined}
        className={`rounded-full px-3 py-1 text-base font-semibold transition ${
          variant === "desktop" ? desktopClasses : mobileClasses
        } ${variant === "mobile" && !isLandingPage ? "py-2" : ""}`}
        onClick={() => setMobileNavOpen(false)}
      >
        {item.label}
      </Link>
    );
  };

  return (
    <div className="gp-marketing-shell gp-marketing-bg-premium relative flex min-h-screen w-full flex-col text-gp-evergreen">
      <header
        className={`sticky top-0 z-40 ${
          isLandingPage
            ? "pt-3"
            : "border-b border-gp-evergreen/30 bg-gp-evergreen pt-2"
        }`}
      >
        <div
          className={`mx-auto flex items-center justify-between ${
            isLandingPage
              ? "max-w-5xl rounded-[1.85rem] border border-gp-evergreen/15 bg-white/82 px-3 py-2 shadow-sm backdrop-blur-sm sm:px-5 lg:px-6"
              : "gp-site-container pb-2 lg:pb-3"
          }`}
        >
          <Link
            href="/"
            className="flex items-center gap-2.5 rounded-full bg-white/90 px-3.5 py-1.5 text-gp-evergreen shadow-sm sm:gap-3 sm:px-5 sm:py-2"
          >
            <Image
              src="/giftperch_logo_background.png"
              alt="GiftPerch logo"
              width={68}
              height={68}
              className="h-9 w-9 rounded-full border border-gp-cream/30 object-cover sm:h-10 sm:w-10 lg:h-11 lg:w-11"
              priority
            />
            <div className="text-gp-evergreen">
              <p className="text-xl font-semibold leading-tight text-gp-evergreen drop-shadow-[0_1px_2px_rgba(15,61,62,0.2)] sm:text-2xl">
                GiftPerch
              </p>
              <p className="max-w-[170px] text-[9px] font-semibold uppercase tracking-[0.3em] text-gp-evergreen/70 sm:max-w-none sm:text-[10px] sm:tracking-[0.35em]">
                Thoughtful gifting, reimagined
              </p>
            </div>
          </Link>
          <div className="hidden items-center gap-2.5 sm:flex">
            <nav
              aria-label="Main"
              className={`flex items-center ${isLandingPage ? "gap-4" : "mr-2 gap-1"}`}
            >
              {navItems.map((item) => renderNavLink(item, "desktop"))}
            </nav>
            {headerAuth === "member" ? (
              <Link
                href="/dashboard"
                className="gp-btn gp-btn--gold gp-btn--sm px-4"
              >
                Go to dashboard
              </Link>
            ) : (
              <div
                className="flex items-center gap-2.5"
                aria-hidden={headerAuth === "pending" ? true : undefined}
                style={headerAuth === "pending" ? { visibility: "hidden" } : undefined}
              >
                <Link
                  href="/auth/login"
                  className="gp-btn gp-btn--secondary gp-btn--sm px-4"
                  tabIndex={headerAuth === "pending" ? -1 : undefined}
                >
                  Login
                </Link>
                <Link
                  href="/auth/signup"
                  className="gp-btn gp-btn--gold gp-btn--sm px-4"
                  tabIndex={headerAuth === "pending" ? -1 : undefined}
                >
                  Sign Up
                </Link>
              </div>
            )}
          </div>
          <button
            type="button"
            className={`inline-flex h-9 w-9 items-center justify-center rounded-full border text-gp-evergreen shadow-sm transition sm:hidden ${
              isLandingPage
                ? "border-gp-evergreen/25 bg-white hover:bg-gp-cream/80"
                : "border-gp-cream/40 bg-gp-cream/90 hover:bg-gp-cream"
            }`}
            aria-expanded={mobileNavOpen}
            aria-label="Toggle navigation menu"
            onClick={() => setMobileNavOpen((prev) => !prev)}
          >
            <MenuIcon className="h-4 w-4" />
          </button>
        </div>
        {mobileNavOpen ? (
          <div
            className={`px-4 py-3 text-sm sm:hidden ${
              isLandingPage
                ? "border-t border-gp-evergreen/12 bg-white/95 text-gp-evergreen"
                : "border-t border-gp-cream/20 bg-gp-evergreen text-gp-cream"
            }`}
          >
            <div className="flex flex-col gap-3">
              {navItems.map((item) => renderNavLink(item, "mobile"))}
              {headerAuth === "member" ? (
                <Link
                  href="/dashboard"
                  className="gp-btn gp-btn--gold w-full justify-center"
                  onClick={() => setMobileNavOpen(false)}
                >
                  Go to dashboard
                </Link>
              ) : headerAuth === "pending" ? null : (
              <>
              <Link
                href="/auth/login"
                className={`w-full justify-center ${
                  isLandingPage
                    ? "gp-btn gp-btn--ghost"
                    : "gp-btn gp-btn--secondary"
                }`}
                onClick={() => setMobileNavOpen(false)}
              >
                Sign in
              </Link>
              <Link
                href="/auth/signup"
                className={`w-full justify-center ${
                  isLandingPage
                    ? "gp-btn gp-btn--primary"
                    : "gp-btn gp-btn--gold"
                }`}
                onClick={() => setMobileNavOpen(false)}
              >
                Get started
              </Link>
              </>
              )}
            </div>
          </div>
        ) : null}
      </header>
      <div
        className={`gp-marketing-bottom-fade flex flex-1 flex-col ${
          isLandingPage
            ? "gp-marketing-landing-arc gp-home-landing-arc gp-hero-arc"
            : ""
        }`}
      >
        <main
          id="gp-main-content"
          className={
            isLandingPage || isEditorialPage
              ? "w-full flex-1"
              : "mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6 lg:px-6"
          }
        >
          {children}
        </main>
        <footer className="gp-site-footer">
          <div className="gp-site-container gp-site-footer-inner">
            <div className="gp-site-footer-brand">
              <Link
                href="/"
                className="inline-flex items-center gap-3 rounded-full text-gp-evergreen"
              >
                <Image
                  src="/giftperch_logo_background.png"
                  alt=""
                  width={68}
                  height={68}
                  className="h-11 w-11 rounded-full border border-gp-evergreen/10 object-cover"
                />
                <span className="font-[family-name:var(--font-display)] text-2xl font-semibold">
                  GiftPerch
                </span>
              </Link>
              <p className="mt-3 max-w-xs text-sm leading-relaxed text-gp-evergreen/70">
                Thoughtful gifting, reimagined. Recipient profiles, occasions,
                and PerchPal ideas in one calm place.
              </p>
            </div>
            <nav aria-label="Footer" className="gp-site-footer-links">
              <div>
                <p className="gp-site-footer-heading">Explore</p>
                <ul>
                  <li>
                    <Link href="/">Home</Link>
                  </li>
                  <li>
                    <Link href="/blog">Journal</Link>
                  </li>
                  <li>
                    <Link href="/auth/signup">Create an account</Link>
                  </li>
                  <li>
                    <Link href="/auth/login">Log in</Link>
                  </li>
                </ul>
              </div>
              <div>
                <p className="gp-site-footer-heading">Support &amp; legal</p>
                <ul>
                  <li>
                    <Link href="/contact">Contact</Link>
                  </li>
                  <li>
                    <Link href="/privacy">Privacy Policy</Link>
                  </li>
                  <li>
                    <Link href="/terms">Terms of Service</Link>
                  </li>
                </ul>
              </div>
            </nav>
          </div>
          <div className="gp-site-container">
            <div className="gp-site-footer-legal">
              <p>© {year} GiftPerch. All rights reserved.</p>
              <div className="gp-site-footer-disclosures">
                <p>
                  Some links on GiftPerch are affiliate links, and GiftPerch may
                  earn a commission on qualifying purchases.
                </p>
                <p>As an Amazon Associate, I earn from qualifying purchases.</p>
              </div>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
