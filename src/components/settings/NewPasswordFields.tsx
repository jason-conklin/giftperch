"use client";

import { Check, Circle } from "lucide-react";
import { PasswordInput } from "@/components/auth/PasswordInput";
import { estimatePasswordStrength, passwordRequirements } from "@/lib/accountSecurity";
import styles from "./AccountInformation.module.css";

type Props = {
  idPrefix: string;
  password: string;
  confirmation: string;
  onPasswordChange: (value: string) => void;
  onConfirmationChange: (value: string) => void;
  disabled?: boolean;
  newLabel?: string;
};

/** New password + confirmation, with requirements and a local strength estimate. */
export function NewPasswordFields({
  idPrefix,
  password,
  confirmation,
  onPasswordChange,
  onConfirmationChange,
  disabled,
  newLabel = "New password",
}: Props) {
  const strength = estimatePasswordStrength(password);
  const requirements = passwordRequirements(password);
  const mismatch = confirmation.length > 0 && confirmation !== password;

  return (
    <>
      <div className={styles.field}>
        <label htmlFor={`${idPrefix}-new`}>{newLabel}</label>
        <PasswordInput
          id={`${idPrefix}-new`}
          name="new-password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(event) => onPasswordChange(event.target.value)}
          disabled={disabled}
          aria-describedby={`${idPrefix}-requirements ${idPrefix}-strength`}
          className="gp-input"
          spellCheck={false}
          autoCapitalize="none"
        />
        <div className={styles.strength} id={`${idPrefix}-strength`} aria-live="polite">
          <span className={styles.meter} data-score={strength.score} aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </span>
          <span className={styles.strengthLabel}>
            {strength.label ? `Strength: ${strength.label}` : " "}
          </span>
        </div>
        <ul className={styles.requirements} id={`${idPrefix}-requirements`} aria-label="Password requirements">
          {requirements.map((rule) => (
            <li key={rule.id} data-met={rule.met}>
              {rule.met ? <Check aria-hidden="true" /> : <Circle aria-hidden="true" />}
              <span>{rule.label}</span>
              <span className="sr-only">{rule.met ? " (met)" : " (not yet met)"}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className={styles.field}>
        <label htmlFor={`${idPrefix}-confirm`}>Confirm new password</label>
        <PasswordInput
          id={`${idPrefix}-confirm`}
          name="confirm-password"
          autoComplete="new-password"
          required
          value={confirmation}
          onChange={(event) => onConfirmationChange(event.target.value)}
          disabled={disabled}
          aria-invalid={mismatch || undefined}
          aria-describedby={mismatch ? `${idPrefix}-mismatch` : undefined}
          className="gp-input"
          spellCheck={false}
          autoCapitalize="none"
        />
        {mismatch ? (
          <p className={styles.fieldHint} id={`${idPrefix}-mismatch`}>
            The passwords don&apos;t match yet.
          </p>
        ) : null}
      </div>
    </>
  );
}
