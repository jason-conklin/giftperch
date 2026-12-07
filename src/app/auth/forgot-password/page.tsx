"use client";

import { Suspense, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { looksLikeEmail } from "@/lib/accountSecurity";
import { buildAuthHref, safeInternalPath } from "@/lib/safeRedirect";

const FIELD_CLASS =
  "w-full rounded-2xl border border-gp-evergreen/30 bg-transparent px-4 py-2 text-gp-evergreen focus:border-gp-evergreen focus:outline-none";

function ForgotPasswordContent() {
  const searchParams = useSearchParams();
  // Kept so a sign-in started from a shared profile can continue afterwards.
  const returnPath = safeInternalPath(searchParams?.get("redirect"), "");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [sentMessage, setSentMessage] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const busyRef = useRef(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busyRef.current) return;
    if (!looksLikeEmail(email)) {
      setError("Enter a valid email address.");
      return;
    }
    busyRef.current = true;
    setIsLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/password-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), next: returnPath || undefined }),
      });
      const body = (await response.json().catch(() => ({}))) as { message?: string; error?: string };
      if (response.status === 429) {
        setError(body.error ?? "Too many requests. Please wait a few minutes and try again.");
      } else if (!response.ok) {
        setError(body.error ?? "We couldn't send the email. Please try again.");
      } else {
        setSentMessage(
          body.message ??
            "If an account exists for that email, we've sent a link to reset your password.",
        );
      }
    } catch {
      setError("We couldn't send the email. Please try again.");
    } finally {
      busyRef.current = false;
      setIsLoading(false);
    }
  };

  return (
    <section className="mx-auto max-w-md space-y-6 rounded-3xl border border-gp-evergreen/20 bg-white/90 p-8 shadow-sm">
      <div className="space-y-2 text-center">
        <p className="text-sm uppercase tracking-wide text-gp-evergreen/60">Account recovery</p>
        <h1 className="text-3xl font-semibold text-gp-evergreen">Reset your password</h1>
        <p className="text-sm text-gp-evergreen/70">
          Enter the email you use for GiftPerch and we&apos;ll send you a secure link to choose a new
          password.
        </p>
      </div>

      {sentMessage ? (
        <div role="status" className="space-y-3 rounded-2xl bg-gp-cream px-4 py-4 text-sm text-gp-evergreen">
          <p className="font-semibold">Check your email</p>
          <p>{sentMessage}</p>
          <p className="text-gp-evergreen/70">The link works once and expires after a short time.</p>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={handleSubmit} noValidate>
          <div className="space-y-2">
            <label htmlFor="email" className="text-sm font-medium text-gp-evergreen">
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "forgot-error" : undefined}
              className={FIELD_CLASS}
            />
          </div>
          <button
            type="submit"
            className="gp-btn gp-btn--primary gp-btn--md w-full disabled:cursor-not-allowed"
            disabled={isLoading}
          >
            {isLoading ? "Sending..." : "Send reset link"}
          </button>
          {error ? (
            <p id="forgot-error" role="alert" className="rounded-2xl bg-red-50 px-4 py-2 text-sm text-red-700">
              {error}
            </p>
          ) : null}
        </form>
      )}

      <p className="text-center text-sm text-gp-evergreen/80">
        Remembered it?{" "}
        <Link
          href={buildAuthHref("login", returnPath || null)}
          className="font-semibold text-gp-evergreen underline-offset-4 hover:underline"
        >
          Back to sign in
        </Link>
      </p>
    </section>
  );
}

export default function ForgotPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[40vh] items-center justify-center text-sm text-gp-evergreen/70">
          Loading...
        </div>
      }
    >
      <ForgotPasswordContent />
    </Suspense>
  );
}
