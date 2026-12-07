import type { Metadata } from "next";

// Same public shell as the sign-in pages.
export { default } from "../auth/layout";

export const metadata: Metadata = {
  title: "Email preferences | GiftPerch",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
