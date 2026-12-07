"use client";

import { Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { KeyRound } from "lucide-react";
import { getInitialAuthRedirect, getSupabaseBrowserClient } from "@/lib/supabaseClient";
import {
  isRecoveryArrival,
  newPasswordError,
  passwordUpdateErrorMessage,
  recoveryLinkError,
} from "@/lib/accountSecurity";
import { safeInternalPath } from "@/lib/safeRedirect";
import { NewPasswordFields } from "@/components/settings/NewPasswordFields";

type Phase = "checking" | "ready" | "invalid" | "signed_in" | "done";

type LinkCheck =
  | { phase: "ready" | "signed_in"; email: string }
  | { phase: "invalid"; email: ""; reason: "expired" | "invalid" };

const invalid = (reason: "expired" | "invalid"): LinkCheck => ({ phase: "invalid", email: "", reason });

async function checkRecoveryLink(supabase: ReturnType<typeof getSupabaseBrowserClient>): Promise<LinkCheck> {
  // What the email link put in the URL, captured before supabase-js tidied it.
  const arrival = getInitialAuthRedirect();
  const linkError =
    arrival.errorCode ?? recoveryLinkError(window.location.hash, window.location.search);
  if (linkError) return invalid(/expired/i.test(linkError) ? "expired" : "invalid");

  const query = new URLSearchParams(window.location.search);
  const tokenHash = query.get("token_hash");
  if (tokenHash && query.get("type") === "recovery") {
    // Drop the one-time token from the address bar, keeping only the return path.
    query.delete("token_hash");
    query.delete("type");
    const rest = query.toString();
    window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : ""));
    const { data, error } = await supabase.auth.verifyOtp({ type: "recovery", token_hash: tokenHash });
    if (error || !data.session) return invalid(error?.code === "otp_expired" ? "expired" : "invalid");
    return { phase: "ready", email: data.session.user.email ?? "" };
  }

  // Default links: supabase-js has exchanged the URL fragment for a session by
  // the time getSession resolves.
  const { data } = await supabase.auth.getSession();
  const session = data.session;
  if (!session) return invalid("invalid");
  return isRecoveryArrival(arrival, session.access_token)
    ? { phase: "ready", email: session.user.email ?? "" }
    : { phase: "signed_in", email: session.user.email ?? "" };
}

/**
 * Landing page for Supabase password recovery links (Forgot password, and Set
 * password for Google sign-ups).
 *
 * What the checks below do, and what they do not:
 * - They decide which screen to show. Someone who opens this page while signed
 *   in normally (password, Google, or an ordinary magic link) sees "You're
 *   already signed in" and is sent to Settings, where changing a password needs
 *   the current one.
 * - They are NOT an authorization boundary. Supabase Auth decides whether a
 *   password may change. It treats every email-link session (magic link, signup
 *   confirmation, recovery; amr "otp") as a recovery session, which may set a
 *   password without the current one. It also stores magic-link and recovery
 *   tokens in the same column, so a magic-link token presented as
 *   `type=recovery` verifies as a recovery. No client-side signal (the fragment
 *   `type`, supabase-js's PASSWORD_RECOVERY event, or a verifyOtp type) can
 *   prove which email was requested. Every such session proves the same thing:
 *   control of the account's inbox, which can request a recovery email at any
 *   time anyway.
 *
 * Supports both link styles:
 * - a template linking to `?token_hash=...&type=recovery`: the page verifies the
 *   token itself with verifyOtp({ type: "recovery" }); and
 * - the default template, which redirects here with the session in the URL
 *   fragment. The fragment's `type=recovery`, captured on arrival, is required,
 *   as well as an email-link session less than an hour old.
 * Expired, used and tampered links are rejected by Supabase and shown as
 * "expired" or "isn't valid".
 */
function ResetPasswordContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = useMemo(() => getSupabaseBrowserClient(), []);
  const nextPath = safeInternalPath(searchParams?.get("next"));

  const [phase, setPhase] = useState<Phase>("checking");
  const [invalidReason, setInvalidReason] = useState<"expired" | "invalid">("invalid");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  // The link is checked once per page load (a token hash can only be used once),
  // even if React runs the effect twice in development.
  const checkRef = useRef<Promise<LinkCheck> | null>(null);
  useEffect(() => {
    let active = true;
    checkRef.current ??= checkRecoveryLink(supabase);
    void checkRef.current.then((result) => {
      if (!active) return;
      setEmail(result.email);
      if (result.phase === "invalid") setInvalidReason(result.reason);
      setPhase(result.phase);
    });
    return () => {
      active = false;
    };
  }, [supabase]);

  useEffect(() => {
    if (phase === "done" || phase === "invalid") headingRef.current?.focus();
  }, [phase]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busyRef.current) return;
    const problem = newPasswordError(password, confirmation, { email });
    if (problem) {
      setError(problem);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        setError(passwordUpdateErrorMessage(updateError));
        return;
      }
      setPassword("");
      setConfirmation("");
      setPhase("done");
    } catch {
      setError("We couldn't update your password. Please try again.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const forgotHref =
    nextPath !== "/dashboard"
      ? `/auth/forgot-password?redirect=${encodeURIComponent(nextPath)}`
      : "/auth/forgot-password";

  return (
    <section className="mx-auto max-w-md space-y-6 rounded-3xl border border-gp-evergreen/20 bg-white/90 p-8 shadow-sm">
      {phase === "checking" ? (
        <p role="status" className="text-center text-sm text-gp-evergreen/70">
          Checking your reset link...
        </p>
      ) : phase === "invalid" ? (
        <div className="space-y-4 text-center">
          <p className="text-sm uppercase tracking-wide text-gp-evergreen/60">Account recovery</p>
          <h1 ref={headingRef} tabIndex={-1} className="text-3xl font-semibold text-gp-evergreen outline-none">
            {invalidReason === "expired" ? "This link has expired" : "This link isn't valid"}
          </h1>
          <p className="text-sm text-gp-evergreen/70">
            Reset links work once and expire after a short time. Request a new one and use the most
            recent email.
          </p>
          <Link href={forgotHref} className="gp-btn gp-btn--primary gp-btn--md w-full">
            Request a new link
          </Link>
          <p className="text-sm text-gp-evergreen/80">
            <Link href="/auth/login" className="font-semibold underline-offset-4 hover:underline">
              Back to sign in
            </Link>
          </p>
        </div>
      ) : phase === "signed_in" ? (
        <div className="space-y-4 text-center">
          <h1 className="text-3xl font-semibold text-gp-evergreen">You&apos;re already signed in</h1>
          <p className="text-sm text-gp-evergreen/70">
            To change your password, go to Settings and choose Change password. If you meant to use
            a reset link, open the newest one from your email.
          </p>
          <Link href="/settings" className="gp-btn gp-btn--primary gp-btn--md w-full">
            Go to Settings
          </Link>
        </div>
      ) : phase === "done" ? (
        <div className="space-y-4 text-center" role="status">
          <p className="text-sm uppercase tracking-wide text-gp-evergreen/60">All set</p>
          <h1 ref={headingRef} tabIndex={-1} className="text-3xl font-semibold text-gp-evergreen outline-none">
            Your password has been updated
          </h1>
          <p className="text-sm text-gp-evergreen/70">
            You&apos;re signed in here. For your security, other devices have been signed out.
          </p>
          <button
            type="button"
            className="gp-btn gp-btn--primary gp-btn--md w-full"
            onClick={() => router.replace(nextPath)}
          >
            Continue to GiftPerch
          </button>
        </div>
      ) : (
        <>
          <div className="space-y-2 text-center">
            <p className="text-sm uppercase tracking-wide text-gp-evergreen/60">Account recovery</p>
            <h1 className="text-3xl font-semibold text-gp-evergreen">Choose a new password</h1>
            {email ? (
              <p className="text-sm text-gp-evergreen/70">
                For <strong className="break-all">{email}</strong>
              </p>
            ) : null}
          </div>
          <form className="space-y-4" onSubmit={handleSubmit} noValidate>
            <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
            <NewPasswordFields
              idPrefix="reset"
              password={password}
              confirmation={confirmation}
              onPasswordChange={setPassword}
              onConfirmationChange={setConfirmation}
              disabled={busy}
            />
            {error ? (
              <p role="alert" className="rounded-2xl bg-red-50 px-4 py-2 text-sm text-red-700">
                {error}
              </p>
            ) : null}
            <button
              type="submit"
              className="gp-btn gp-btn--primary gp-btn--md inline-flex w-full items-center justify-center gap-2 disabled:cursor-not-allowed"
              disabled={busy}
            >
              <KeyRound aria-hidden="true" className="h-4 w-4" />
              {busy ? "Saving..." : "Save new password"}
            </button>
          </form>
        </>
      )}
    </section>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[40vh] items-center justify-center text-sm text-gp-evergreen/70">
          Loading...
        </div>
      }
    >
      <ResetPasswordContent />
    </Suspense>
  );
}
