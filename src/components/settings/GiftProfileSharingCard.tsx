"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Link2, RefreshCw } from "lucide-react";
import { APP_GOLD_ACTION } from "@/components/ui/appActionStyles";
import { getSupabaseBrowserClient } from "@/lib/supabaseClient";
import { giftProfileSharePath } from "@/lib/selfProfileSharing";

export type GiftProfileShareState = {
  self_slug: string | null;
  self_share_enabled: boolean;
};

type Props = {
  share: GiftProfileShareState;
  shareOrigin: string;
  onShareChange: (next: GiftProfileShareState) => void;
};

type Pending = null | "enable" | "disable" | "regenerate";
type Confirming = null | "disable" | "regenerate";

/** What sharing does, in plain words. Kept in step with the import and public page. */
export const GIFT_PROFILE_PRIVACY_POINTS = [
  "Anyone with your link can see your name, photo or avatar, birthday (month and day only, never the year), interests, things to avoid, and additional details.",
  "Your email, account details, recipients, saved gifts, and gift history always stay private.",
  "When someone adds you to their GiftPerch, they get their own copy of those details, with your birthday as month and day only.",
  "Turning off sharing or creating a new link stops the old link right away. It doesn’t remove copies people have already added.",
  "Changes you make later aren’t sent to existing copies.",
] as const;

function rpcErrorMessage(message: string | undefined, fallback: string) {
  if (message?.includes("gift_profile_missing")) return "Save your gift profile first, then turn on sharing.";
  if (message?.includes("sharing_disabled")) return "Sharing is off. Turn it on to get a link.";
  if (message?.includes("not_authenticated")) return "Your session expired. Log in again to manage sharing.";
  return fallback;
}

export function GiftProfileSharingCard({ share, shareOrigin, onShareChange }: Props) {
  const supabase = useMemo(() => getSupabaseBrowserClient(), []);
  const [pending, setPending] = useState<Pending>(null);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const linkInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current);
  }, []);

  const isSharing = share.self_share_enabled && Boolean(share.self_slug);
  const shareUrl = isSharing && share.self_slug
    ? `${shareOrigin}${giftProfileSharePath(share.self_slug)}`
    : "";

  const runRpc = async (
    kind: Exclude<Pending, null>,
    call: () => PromiseLike<{ data: unknown; error: { message?: string } | null }>,
    success: string,
    failure: string,
  ) => {
    setPending(kind);
    setError("");
    setMessage("");
    setCopied(false);
    try {
      const { data, error: rpcError } = await call();
      if (rpcError) throw new Error(rpcErrorMessage(rpcError.message, failure));
      const row = (Array.isArray(data) ? data[0] : data) as
        | { share_token: string | null; share_enabled: boolean }
        | undefined;
      onShareChange({
        self_slug: row?.share_token ?? null,
        self_share_enabled: Boolean(row?.share_enabled),
      });
      setMessage(success);
      setConfirming(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : failure);
    } finally {
      setPending(null);
    }
  };

  const enableSharing = () =>
    runRpc(
      "enable",
      () => supabase.rpc("set_gift_profile_sharing", { p_enabled: true }),
      "Sharing is on. Copy your link to send it.",
      "We couldn’t turn on sharing. Please try again.",
    );

  const disableSharing = () =>
    runRpc(
      "disable",
      () => supabase.rpc("set_gift_profile_sharing", { p_enabled: false }),
      "Sharing is off. Your previous link no longer works.",
      "We couldn’t turn off sharing. Please try again.",
    );

  const regenerateLink = () =>
    runRpc(
      "regenerate",
      () => supabase.rpc("regenerate_gift_profile_share_token"),
      "New link created. Your previous link no longer works.",
      "We couldn’t create a new link. Please try again.",
    );

  const copyLink = async () => {
    if (!shareUrl) return;
    setError("");
    setMessage("");
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2500);
    } catch {
      linkInputRef.current?.select();
      setError("We couldn’t copy automatically. The link is selected, so you can copy it yourself.");
    }
  };

  return (
    <div className="space-y-4 rounded-xl border border-gp-evergreen/15 bg-white/90 p-4 text-sm text-gp-evergreen sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-base font-semibold">
            <Link2 aria-hidden="true" className="h-4 w-4" />
            Share your gift profile
          </p>
          <p className="mt-1 text-gp-evergreen/70">
            {isSharing
              ? "Sharing is on. People with your link can view your gift profile and add you to their recipients."
              : "Sharing is off. Nobody can view your gift profile until you turn sharing on."}
          </p>
        </div>
        <span
          className={`inline-flex shrink-0 items-center rounded-full px-3 py-1 text-xs font-semibold ${
            isSharing ? "bg-[#e3f1e8] text-[#1d5b3a]" : "bg-gp-evergreen/8 text-gp-evergreen/70"
          }`}
        >
          {isSharing ? "Sharing on" : "Sharing off"}
        </span>
      </div>

      <ul
        aria-label="How sharing works"
        className="list-disc space-y-1 rounded-lg bg-gp-cream/70 py-2.5 pl-7 pr-3 leading-6 text-gp-evergreen/80"
      >
        {GIFT_PROFILE_PRIVACY_POINTS.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>

      {isSharing ? (
        <>
          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="sr-only" htmlFor="gift-profile-share-link">Your share link</label>
            <input
              id="gift-profile-share-link"
              ref={linkInputRef}
              className="gp-input min-w-0 flex-1 font-mono text-xs sm:text-sm"
              readOnly
              value={shareUrl}
              onFocus={(event) => event.currentTarget.select()}
            />
            <button
              type="button"
              className={`${APP_GOLD_ACTION} shrink-0 px-4 py-2.5 text-sm`}
              onClick={() => void copyLink()}
              disabled={pending !== null}
            >
              {copied ? <Check aria-hidden="true" className="h-4 w-4" /> : <Copy aria-hidden="true" className="h-4 w-4" />}
              {copied ? "Copied" : "Copy link"}
            </button>
          </div>
          <span className="sr-only" role="status" aria-live="polite">
            {copied ? "Share link copied to clipboard." : ""}
          </span>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <a
              href={giftProfileSharePath(share.self_slug ?? "")}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-semibold underline-offset-4 hover:underline"
            >
              <ExternalLink aria-hidden="true" className="h-4 w-4" />
              Preview profile
            </a>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 font-semibold underline-offset-4 hover:underline disabled:opacity-60"
              onClick={() => setConfirming("regenerate")}
              disabled={pending !== null}
            >
              <RefreshCw aria-hidden="true" className="h-4 w-4" />
              Regenerate link
            </button>
            <button
              type="button"
              className="font-semibold text-[#8b342d] underline-offset-4 hover:underline disabled:opacity-60"
              onClick={() => setConfirming("disable")}
              disabled={pending !== null}
            >
              Turn off sharing
            </button>
          </div>

          {confirming ? (
            <div
              role="alertdialog"
              aria-labelledby="gift-share-confirm-title"
              aria-describedby="gift-share-confirm-body"
              className="space-y-3 rounded-lg border border-gp-evergreen/20 bg-gp-cream/60 p-4"
            >
              <p id="gift-share-confirm-title" className="font-semibold">
                {confirming === "regenerate" ? "Create a new link?" : "Turn off sharing?"}
              </p>
              <p id="gift-share-confirm-body" className="text-gp-evergreen/75">
                {confirming === "regenerate"
                  ? "Your current link will stop working right away. Anyone who needs access will need the new link. People who already added you keep their own copy."
                  : "Your current link will stop working right away. If you turn sharing on again later, you’ll get a new link. People who already added you keep their own copy."}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={`${APP_GOLD_ACTION} px-4 py-2 text-sm`}
                  onClick={() => void (confirming === "regenerate" ? regenerateLink() : disableSharing())}
                  disabled={pending !== null}
                  autoFocus
                >
                  {pending === "regenerate"
                    ? "Creating link…"
                    : pending === "disable"
                      ? "Turning off…"
                      : confirming === "regenerate"
                        ? "Create new link"
                        : "Turn off sharing"}
                </button>
                <button
                  type="button"
                  className="gp-secondary-button cursor-pointer"
                  onClick={() => setConfirming(null)}
                  disabled={pending !== null}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <button
          type="button"
          className={`${APP_GOLD_ACTION} px-4 py-2.5 text-sm`}
          onClick={() => void enableSharing()}
          disabled={pending !== null}
        >
          {pending === "enable" ? "Turning on…" : "Turn on sharing"}
        </button>
      )}

      {message ? (
        <p role="status" className="text-gp-evergreen/80">{message}</p>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-red-700">{error}</p>
      ) : null}
    </div>
  );
}
