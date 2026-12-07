"use client";

import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { CalendarHeart, Newspaper, ShieldCheck, TrendingUp } from "lucide-react";
import { useSupabaseSession } from "@/lib/hooks/useSupabaseSession";
import { getSupabaseBrowserClient } from "@/lib/supabaseClient";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  REMINDER_LEAD_DAY_OPTIONS,
  reminderLeadDaysLabel,
  type NotificationPreferences,
  type NotificationSettingsResponse,
  type ReminderLeadDays,
} from "@/lib/notificationPreferences";
import rowStyles from "./AccountInformation.module.css";
import styles from "./NotificationPreferencesCard.module.css";

type FormState = NotificationPreferences & { affiliateReports: boolean | null };

const LOAD_ERROR = "We couldn't load your notification preferences. Refresh the page to try again.";

function formFrom(response: NotificationSettingsResponse): FormState {
  return { ...response.preferences, affiliateReports: response.admin?.affiliateReports ?? null };
}

function sameForm(a: FormState, b: FormState) {
  return (
    a.occasionReminders === b.occasionReminders &&
    a.weeklyDigest === b.weeklyDigest &&
    a.reminderLeadDays === b.reminderLeadDays &&
    a.affiliateReports === b.affiliateReports
  );
}

/**
 * Settings > Notifications: optional emails, all off until the person turns
 * them on. Reads and saves only through /api/settings/notifications, which
 * verifies the user and, for the admin-only option, administrator status on
 * the server. Nothing else on the Settings page can change these values.
 */
export function NotificationPreferencesCard() {
  const { status, user } = useSupabaseSession();
  const supabase = useMemo(() => getSupabaseBrowserClient(), []);
  const ids = useId();

  const [saved, setSaved] = useState<FormState | null>(null);
  const [form, setForm] = useState<FormState>({ ...DEFAULT_NOTIFICATION_PREFERENCES, affiliateReports: null });
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const authHeader = async (): Promise<Record<string, string> | null> => {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : null;
  };

  useEffect(() => {
    if (status !== "authenticated" || !user?.id) return;
    let active = true;
    const load = async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        if (!token) throw new Error("no session");
        const response = await fetch("/api/settings/notifications", {
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) throw new Error(String(response.status));
        const body = (await response.json()) as NotificationSettingsResponse;
        if (!active) return;
        const next = formFrom(body);
        setSaved(next);
        setForm(next);
        setLoadError("");
      } catch {
        if (active) setLoadError(LOAD_ERROR);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [status, supabase, user?.id]);

  const loaded = saved !== null;
  const dirty = loaded && !sameForm(form, saved);
  const disabled = !loaded || saving;

  const update = (patch: Partial<FormState>) => {
    setMessage(null);
    setForm((current) => ({ ...current, ...patch }));
  };

  const handleSave = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    setMessage(null);
    try {
      const headers = await authHeader();
      if (!headers) throw new Error("no session");
      const body: Record<string, unknown> = {
        occasionReminders: form.occasionReminders,
        weeklyDigest: form.weeklyDigest,
        reminderLeadDays: form.reminderLeadDays,
      };
      if (form.affiliateReports !== null) body.affiliateReports = form.affiliateReports;
      const response = await fetch("/api/settings/notifications", {
        method: "PUT",
        cache: "no-store",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.preferences) {
        throw new Error(typeof result?.error === "string" ? result.error : "save failed");
      }
      const next = formFrom(result as NotificationSettingsResponse);
      setSaved(next);
      setForm(next);
      setMessage({ kind: "ok", text: "Notification preferences saved." });
    } catch {
      setMessage({ kind: "error", text: "We couldn't save your notification preferences. Please try again." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      id="notifications"
      className="gp-card flex scroll-mt-24 flex-col gap-5"
      aria-labelledby={`${ids}-title`}
      aria-busy={!loaded && !loadError ? true : undefined}
    >
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gp-evergreen/60">
          Email notifications
        </p>
        <h2 id={`${ids}-title`} className="mt-2 font-display text-2xl font-semibold text-gp-evergreen">
          Notifications
        </h2>
        <p className="mt-2 text-sm leading-6 text-gp-evergreen/70">
          Optional emails from GiftPerch. They stay off until you turn them on.
        </p>
      </header>

      {loadError ? (
        <p className={styles.error} role="alert">
          {loadError}
        </p>
      ) : null}

      <div className={rowStyles.rows}>
        <Option
          id={`${ids}-reminders`}
          icon={<CalendarHeart aria-hidden="true" />}
          title="Occasion reminders"
          description="Get a friendly reminder before birthdays, holidays and other upcoming occasions."
          checked={form.occasionReminders}
          disabled={disabled}
          onChange={(checked) => update({ occasionReminders: checked })}
        >
          <fieldset className={styles.leadTime} disabled={disabled || !form.occasionReminders}>
            <legend>Remind me</legend>
            <div className={styles.segments}>
              {REMINDER_LEAD_DAY_OPTIONS.map((days) => (
                <label key={days} className={styles.segment}>
                  <input
                    type="radio"
                    name={`${ids}-lead-days`}
                    value={days}
                    checked={form.reminderLeadDays === days}
                    onChange={() => update({ reminderLeadDays: days as ReminderLeadDays })}
                  />
                  <span>{reminderLeadDaysLabel(days)}</span>
                </label>
              ))}
            </div>
            {!form.occasionReminders ? (
              <p className={styles.hint}>Turn on occasion reminders to choose when they arrive.</p>
            ) : null}
          </fieldset>
        </Option>

        <Option
          id={`${ids}-digest`}
          icon={<Newspaper aria-hidden="true" />}
          title="Weekly digest"
          description="Receive a weekly summary of upcoming occasions and your gift planning activity."
          checked={form.weeklyDigest}
          disabled={disabled}
          onChange={(checked) => update({ weeklyDigest: checked })}
        />

        {form.affiliateReports !== null ? (
          <Option
            id={`${ids}-affiliate`}
            icon={<TrendingUp aria-hidden="true" />}
            title="Affiliate performance"
            adminOnly
            description="A weekly summary of affiliate clicks and conversions."
            checked={form.affiliateReports}
            disabled={disabled}
            onChange={(checked) => update({ affiliateReports: checked })}
          />
        ) : null}
      </div>

      <p className={styles.note}>
        <ShieldCheck aria-hidden="true" />
        <span>
          Important account and security emails, like sign-in links and password resets, are always sent and
          aren&apos;t affected by these preferences.
        </span>
      </p>

      <div className={styles.footer}>
        <button
          type="button"
          className="cursor-pointer rounded-full bg-gp-evergreen px-5 py-2 text-sm font-semibold text-gp-cream transition hover:bg-[#0c3132] disabled:cursor-not-allowed disabled:opacity-60"
          onClick={handleSave}
          disabled={disabled || !dirty}
        >
          {saving ? "Saving..." : "Save notification preferences"}
        </button>
        {message ? (
          <p className={message.kind === "ok" ? styles.status : styles.error} role={message.kind === "ok" ? "status" : "alert"}>
            {message.text}
          </p>
        ) : null}
      </div>
    </section>
  );
}

function Option({
  id,
  icon,
  title,
  description,
  checked,
  disabled,
  adminOnly = false,
  onChange,
  children,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  adminOnly?: boolean;
  onChange: (checked: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <div className={styles.option}>
      <span className={rowStyles.icon}>{icon}</span>
      <div className={styles.optionBody}>
        <div className={styles.optionHead}>
          <div>
            <p id={`${id}-title`} className={styles.optionTitle}>
              {title}
              {adminOnly ? <span className={styles.adminTag}>Admin</span> : null}
            </p>
            <p id={`${id}-description`} className={styles.optionText}>
              {description}
            </p>
          </div>
          <span className={styles.switch}>
            <input
              id={id}
              type="checkbox"
              role="switch"
              checked={checked}
              disabled={disabled}
              aria-labelledby={`${id}-title`}
              aria-describedby={`${id}-description`}
              onChange={(event) => onChange(event.target.checked)}
            />
            <span className={styles.track} aria-hidden="true" />
          </span>
        </div>
        {children}
      </div>
    </div>
  );
}
