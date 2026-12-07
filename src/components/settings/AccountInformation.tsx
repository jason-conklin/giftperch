"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { BadgeCheck, CircleAlert, KeyRound, Lock, Mail } from "lucide-react";
import {
  isEmailVerified,
  signInMethods,
  type PasswordStatus,
} from "@/lib/accountSecurity";
import { PasswordDialog, type PasswordDialogMode } from "./PasswordDialog";
import styles from "./AccountInformation.module.css";

type Props = {
  supabase: SupabaseClient;
  user: User;
};

/** Google's "G" mark, drawn inline so no external image is requested. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path fill="#4285F4" d="M22.6 12.3c0-.8-.1-1.5-.2-2.3H12v4.3h5.9a5 5 0 0 1-2.2 3.3v2.8h3.6c2.1-1.9 3.3-4.8 3.3-8.1z" />
      <path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.8c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.9A11 11 0 0 0 12 23z" />
      <path fill="#FBBC05" d="M5.8 14.1a6.6 6.6 0 0 1 0-4.2V7H2.1a11 11 0 0 0 0 10l3.7-2.9z" />
      <path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2A11 11 0 0 0 2.1 7l3.7 2.9C6.7 7.3 9.1 5.4 12 5.4z" />
    </svg>
  );
}

/**
 * Settings > Account information: the sign-in email (read-only), its
 * verification status, password management and connected sign-in methods.
 *
 * Whether a password is set comes from public.current_user_has_password(),
 * which returns only a boolean for the signed-in user. If that check is not
 * available, the row falls back to a neutral "Manage password" that works for
 * every account type.
 */
export function AccountInformation({ supabase, user }: Props) {
  const [passwordStatus, setPasswordStatus] = useState<PasswordStatus | "loading">("loading");
  const [dialogMode, setDialogMode] = useState<PasswordDialogMode | null>(null);
  const [feedback, setFeedback] = useState("");
  const passwordButtonRef = useRef<HTMLButtonElement | null>(null);

  const email = user.email ?? "";
  const verified = isEmailVerified(user);
  const methods = signInMethods(user);

  const loadPasswordStatus = useCallback(async () => {
    const { data, error } = await supabase.rpc("current_user_has_password");
    if (error || typeof data !== "boolean") return "unknown" as const;
    return data ? ("set" as const) : ("not_set" as const);
  }, [supabase]);

  useEffect(() => {
    let active = true;
    void loadPasswordStatus().then((next) => {
      if (active) setPasswordStatus(next);
    });
    return () => {
      active = false;
    };
  }, [loadPasswordStatus, user.id]);

  const passwordAction =
    passwordStatus === "set"
      ? { mode: "change" as const, label: "Change password" }
      : passwordStatus === "not_set"
        ? { mode: "set" as const, label: "Set password" }
        : passwordStatus === "unknown"
          ? { mode: "manage" as const, label: "Manage password" }
          : null;

  return (
    <section className="gp-card flex flex-col gap-5" aria-labelledby="account-information-title">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gp-evergreen/60">
          Account and security
        </p>
        <h2 id="account-information-title" className="mt-2 font-display text-2xl font-semibold text-gp-evergreen">
          Account information
        </h2>
        <p className="mt-2 text-sm leading-6 text-gp-evergreen/70">
          Manage your account credentials and security.
        </p>
      </header>

      <ul className={styles.rows}>
        <li className={styles.row}>
          <span className={styles.icon}>
            <Mail aria-hidden="true" />
          </span>
          <div className={styles.rowText}>
            <p className={styles.rowLabel}>Email</p>
            <p className={styles.rowValue} title={email}>
              {email || "No email on file"}
            </p>
          </div>
          <div className={styles.rowAction}>
            {verified ? (
              <span className={`${styles.badge} ${styles.badgeOk}`}>
                <BadgeCheck aria-hidden="true" />
                Verified
              </span>
            ) : (
              <span className={`${styles.badge} ${styles.badgeWarn}`}>
                <CircleAlert aria-hidden="true" />
                Not verified
              </span>
            )}
          </div>
        </li>

        <li className={styles.row}>
          <span className={styles.icon}>
            <Lock aria-hidden="true" />
          </span>
          <div className={styles.rowText}>
            <p className={styles.rowLabel}>Password</p>
            {passwordStatus === "loading" ? (
              <p className={styles.rowMuted}>Checking…</p>
            ) : passwordStatus === "set" ? (
              // A fixed mask: it says nothing about the real password or its length.
              <p className={styles.mask} aria-label="Password is set">
                ••••••••••••
              </p>
            ) : passwordStatus === "not_set" ? (
              <p className={styles.rowMuted}>No GiftPerch password set</p>
            ) : (
              <p className={styles.rowMuted}>Set or reset your password by email.</p>
            )}
          </div>
          <div className={styles.rowAction}>
            {passwordAction ? (
              <button
                ref={passwordButtonRef}
                type="button"
                className={styles.action}
                onClick={() => {
                  setFeedback("");
                  setDialogMode(passwordAction.mode);
                }}
                disabled={!email}
              >
                <KeyRound aria-hidden="true" />
                {passwordAction.label}
              </button>
            ) : null}
          </div>
        </li>

        {methods.google ? (
          <li className={styles.row}>
            <span className={styles.icon}>
              <GoogleMark />
            </span>
            <div className={styles.rowText}>
              <p className={styles.rowLabel}>Google sign-in</p>
              <p className={styles.rowMuted}>Your account is connected to Google.</p>
            </div>
            <div className={styles.rowAction}>
              <span className={`${styles.badge} ${styles.badgeOk}`}>Connected</span>
            </div>
          </li>
        ) : null}
      </ul>

      {feedback ? (
        <p role="status" className="rounded-lg bg-gp-cream/80 px-4 py-2 text-sm text-gp-evergreen/80">
          {feedback}
        </p>
      ) : null}

      {dialogMode ? (
        <PasswordDialog
          mode={dialogMode}
          supabase={supabase}
          userId={user.id}
          email={email}
          onClose={() => {
            setDialogMode(null);
            // Keyboard focus goes back to the button that opened the dialog.
            requestAnimationFrame(() => passwordButtonRef.current?.focus());
          }}
          onChanged={(message) => {
            setFeedback(message);
            setPasswordStatus("set");
          }}
        />
      ) : null}
    </section>
  );
}
