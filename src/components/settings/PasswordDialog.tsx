"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { KeyRound, Mail, X } from "lucide-react";
import type { SupabaseClient, UserAttributes } from "@supabase/supabase-js";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { APP_GOLD_ACTION } from "@/components/ui/appActionStyles";
import { newPasswordError, passwordUpdateErrorMessage } from "@/lib/accountSecurity";
import { NewPasswordFields } from "./NewPasswordFields";
import styles from "./AccountInformation.module.css";

export type PasswordDialogMode = "change" | "set" | "manage";

type Props = {
  mode: PasswordDialogMode;
  supabase: SupabaseClient;
  userId: string;
  email: string;
  onClose: () => void;
  /** Called after a successful change, with a message for the page. */
  onChanged: (message: string) => void;
};

const TITLES: Record<PasswordDialogMode, string> = {
  change: "Change password",
  set: "Set a GiftPerch password",
  manage: "Manage your password",
};

/**
 * Password dialog for Settings.
 *
 * - change: the current password is verified by Supabase Auth itself (a fresh
 *   password sign-in for the same account), then the new password is set on
 *   that fresh session with Supabase's updateUser. Supabase then signs out
 *   every other session for the account.
 * - set / manage: for accounts without a known password (for example, Google
 *   sign-ups), Supabase emails a one-time link to the account's own address,
 *   which opens the reset page. Possession of the inbox is the reauthentication.
 *
 * Passwords live only in this component's state while the dialog is open. They
 * are never logged, stored, or sent anywhere except to Supabase Auth.
 */
export function PasswordDialog({ mode, supabase, userId, email, onClose, onChanged }: Props) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const firstFieldRef = useRef<HTMLInputElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const busyRef = useRef(false);
  const onCloseRef = useRef(onClose);

  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [emailSent, setEmailSent] = useState(false);
  // "change" can switch to the email-link view when the current password is
  // unknown (forgotten, or an account first created with a magic link, which
  // Supabase gives a random password the person never saw).
  const [view, setView] = useState<PasswordDialogMode>(mode);
  useEffect(() => {
    // The focused "Forgot" button is gone after switching; keep focus in the dialog.
    if (view !== mode) closeRef.current?.focus();
  }, [view, mode]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const clearSecrets = () => {
    setCurrent("");
    setNext("");
    setConfirmation("");
  };

  const requestClose = () => {
    if (busyRef.current) return;
    clearSecrets();
    onCloseRef.current();
  };
  const requestCloseRef = useRef(requestClose);
  useEffect(() => {
    requestCloseRef.current = requestClose;
  });

  useEffect(() => {
    previouslyFocusedRef.current = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    (firstFieldRef.current ?? closeRef.current)?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        requestCloseRef.current();
      }
      if (event.key === "Tab" && dialogRef.current) {
        const focusable = [
          ...dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]),input:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])',
          ),
        ];
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable.at(-1)!;
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
      previouslyFocusedRef.current?.focus();
    };
  }, []);

  const begin = () => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setError("");
    return true;
  };
  const finish = () => {
    busyRef.current = false;
    setBusy(false);
  };

  const handleChange = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!current) {
      setError("Enter your current password.");
      return;
    }
    const problem = newPasswordError(next, confirmation, { currentPassword: current, email });
    if (problem) {
      setError(problem);
      return;
    }
    if (!begin()) return;
    try {
      // 1. Supabase verifies the current password with a fresh sign-in.
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email,
        password: current,
      });
      if (signInError || !data.session) {
        setError(
          signInError?.code === "invalid_credentials" || signInError?.status === 400
            ? "Your current password is incorrect."
            : passwordUpdateErrorMessage(signInError),
        );
        return;
      }
      if (data.user?.id !== userId) {
        // Never expected; refuse rather than change a different account.
        setError("We couldn't verify your account. Please sign in again.");
        return;
      }

      // 2. Update on that freshly authenticated session. current_password is
      //    also sent so projects requiring it ("secure password change") work.
      const attributes = { password: next, current_password: current } as UserAttributes;
      const { error: updateError } = await supabase.auth.updateUser(attributes);
      if (updateError) {
        setError(passwordUpdateErrorMessage(updateError));
        return;
      }
      clearSecrets();
      onChanged("Password updated. You've been signed out on your other devices.");
      busyRef.current = false;
      onCloseRef.current();
    } catch {
      setError("We couldn't update your password. Please try again.");
    } finally {
      finish();
    }
  };

  const handleSendLink = async () => {
    if (!begin()) return;
    try {
      const response = await fetch("/api/auth/password-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, next: "/settings" }),
      });
      if (response.status === 429) {
        setError("Too many requests. Please wait a few minutes and try again.");
        return;
      }
      if (!response.ok) {
        setError("We couldn't send the email. Please try again.");
        return;
      }
      setEmailSent(true);
    } catch {
      setError("We couldn't send the email. Please try again.");
    } finally {
      finish();
    }
  };

  return (
    <div
      className={styles.backdrop}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="password-dialog-title"
        aria-describedby="password-dialog-description"
        aria-busy={busy || undefined}
      >
        <header className={styles.dialogHeader}>
          <div>
            <p>Account security</p>
            <h2 id="password-dialog-title">{TITLES[view]}</h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={requestClose}
            aria-label="Close password dialog"
            disabled={busy}
          >
            <X aria-hidden="true" />
          </button>
        </header>

        {view === "change" ? (
          <form className={styles.dialogBody} onSubmit={handleChange} noValidate>
            <p id="password-dialog-description" className={styles.dialogIntro}>
              Enter your current password, then choose a new one. You&apos;ll stay signed in here
              and be signed out on other devices.
            </p>
            {/* Lets password managers file the new password under the right account. */}
            <input
              type="email"
              name="username"
              autoComplete="username"
              value={email}
              readOnly
              hidden
            />
            <div className={styles.field}>
              <label htmlFor="password-current">Current password</label>
              <PasswordInput
                ref={firstFieldRef}
                id="password-current"
                name="current-password"
                autoComplete="current-password"
                required
                value={current}
                onChange={(event) => setCurrent(event.target.value)}
                disabled={busy}
                className="gp-input"
                spellCheck={false}
                autoCapitalize="none"
              />
              <button
                type="button"
                className="cursor-pointer self-start text-sm font-semibold text-gp-evergreen underline-offset-4 hover:underline disabled:cursor-not-allowed"
                onClick={() => {
                  clearSecrets();
                  setError("");
                  setView("manage");
                }}
                disabled={busy}
              >
                Forgot your current password?
              </button>
            </div>
            <NewPasswordFields
              idPrefix="password"
              password={next}
              confirmation={confirmation}
              onPasswordChange={setNext}
              onConfirmationChange={setConfirmation}
              disabled={busy}
            />
            {error ? (
              <p className={styles.error} role="alert">
                {error}
              </p>
            ) : null}
            <div className={styles.dialogActions}>
              <button type="button" className="gp-secondary-button cursor-pointer" onClick={requestClose} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className={APP_GOLD_ACTION} disabled={busy}>
                <KeyRound aria-hidden="true" />
                {busy ? "Updating..." : "Update password"}
              </button>
            </div>
          </form>
        ) : (
          <div className={styles.dialogBody}>
            {emailSent ? (
              <div id="password-dialog-description" role="status" className={styles.sent}>
                <Mail aria-hidden="true" />
                <div>
                  <p className={styles.sentTitle}>Check your inbox</p>
                  <p>
                    We sent a secure link to <strong>{email}</strong>. Open it on this device to{" "}
                    {view === "set" ? "create your GiftPerch password" : "choose a new password"}. The
                    link expires after a short time and works once.
                  </p>
                </div>
              </div>
            ) : (
              <p id="password-dialog-description" className={styles.dialogIntro}>
                {view === "set" ? (
                  <>
                    To keep your account secure, we&apos;ll email a one-time link to{" "}
                    <strong>{email}</strong>. Open it to create a password, so you can also sign in
                    with your email. Your Google sign-in keeps working as before.
                  </>
                ) : (
                  <>
                    We&apos;ll email a one-time link to <strong>{email}</strong>. Open it to set or
                    reset your GiftPerch password. Any other sign-in methods keep working.
                  </>
                )}
              </p>
            )}
            {error ? (
              <p className={styles.error} role="alert">
                {error}
              </p>
            ) : null}
            <div className={styles.dialogActions}>
              <button type="button" className="gp-secondary-button cursor-pointer" onClick={requestClose} disabled={busy}>
                {emailSent ? "Done" : "Cancel"}
              </button>
              {emailSent ? null : (
                <button type="button" className={APP_GOLD_ACTION} onClick={handleSendLink} disabled={busy}>
                  <Mail aria-hidden="true" />
                  {busy ? "Sending..." : "Email me a link"}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
