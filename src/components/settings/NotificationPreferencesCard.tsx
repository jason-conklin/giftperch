"use client";

import { useEffect, useId, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { CalendarHeart, Globe2, ShieldCheck } from "lucide-react";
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
import { detectBrowserTimeZone, supportedTimeZones, timeZoneCity, timeZoneLabel } from "@/lib/timezone";
import rowStyles from "./AccountInformation.module.css";
import styles from "./NotificationPreferencesCard.module.css";

/** "auto" follows the browser's timezone; anything else is a timezone the person picked. */
type TimezoneChoice = string;

type FormState = NotificationPreferences & {
  timezoneChoice: TimezoneChoice;
  /** The stored value, shown when the browser can't detect one. */
  storedTimezone: string | null;
};

const LOAD_ERROR = "We couldn't load your notification preferences. Refresh the page to try again.";
const AUTO = "auto";

// The browser's timezone list never changes while the page is open.
const noSubscription = () => () => {};
const serverNull = () => null;
const EMPTY_ZONES: string[] = [];
const serverEmpty = () => EMPTY_ZONES;
let zoneCache: string[] | null = null;
const cachedTimeZones = () => (zoneCache ??= supportedTimeZones());

function formFrom(response: NotificationSettingsResponse): FormState {
  return {
    ...response.preferences,
    timezoneChoice: response.timezone?.source === "manual" ? response.timezone.value : AUTO,
    storedTimezone: response.timezone?.value ?? null,
  };
}

function sameForm(a: FormState, b: FormState) {
  return (
    a.occasionReminders === b.occasionReminders &&
    a.reminderLeadDays === b.reminderLeadDays &&
    a.timezoneChoice === b.timezoneChoice
  );
}

/**
 * Settings > Notifications: occasion reminder emails, GiftPerch's only optional
 * notification. Off until the person turns them on. Reads and saves only
 * through /api/settings/notifications, which verifies the user on the server.
 * Nothing else on the Settings page can change these values.
 */
export function NotificationPreferencesCard() {
  const { status, user } = useSupabaseSession();
  const supabase = useMemo(() => getSupabaseBrowserClient(), []);
  const ids = useId();

  const [saved, setSaved] = useState<FormState | null>(null);
  const [form, setForm] = useState<FormState>({
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    timezoneChoice: AUTO,
    storedTimezone: null,
  });
  // Browser-only values (null / empty while server rendering, so the markup matches on hydration).
  const detectedZone = useSyncExternalStore(noSubscription, detectBrowserTimeZone, serverNull);
  const zones = useSyncExternalStore(noSubscription, cachedTimeZones, serverEmpty);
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
        reminderLeadDays: form.reminderLeadDays,
      };
      // The delivery timezone: the one the person picked, or the browser's own when "Automatic".
      // Sent with reminders on, or when the choice changed. It never turns anything on by itself.
      const zone = form.timezoneChoice === AUTO ? detectedZone : form.timezoneChoice;
      if (zone && (form.occasionReminders || form.timezoneChoice !== saved?.timezoneChoice)) {
        body.timezone = { value: zone, source: form.timezoneChoice === AUTO ? "detected" : "manual" };
      }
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
          Optional reminder emails from GiftPerch. They stay off until you turn them on.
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
          description="Get a friendly email before your recipients' birthdays and the occasions you've added."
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
          <TimezoneField
            id={`${ids}-timezone`}
            disabled={disabled || !form.occasionReminders}
            choice={form.timezoneChoice}
            detected={detectedZone}
            stored={form.storedTimezone}
            zones={zones}
            remindersOn={form.occasionReminders}
            onChange={(timezoneChoice) => update({ timezoneChoice })}
          />
        </Option>

      </div>

      <p className={styles.note}>
        <ShieldCheck aria-hidden="true" />
        <span>
          Important account and security emails, like sign-in links and password resets, are always sent and
          aren&apos;t affected by this setting.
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

function TimezoneField({
  id,
  disabled,
  choice,
  detected,
  stored,
  zones,
  remindersOn,
  onChange,
}: {
  id: string;
  disabled: boolean;
  choice: TimezoneChoice;
  detected: string | null;
  stored: string | null;
  zones: string[];
  remindersOn: boolean;
  onChange: (choice: TimezoneChoice) => void;
}) {
  const automatic = detected ?? stored;
  const options = choice !== AUTO && !zones.includes(choice) ? [choice, ...zones] : zones;
  const missing = remindersOn && choice === AUTO && !automatic;
  return (
    <div className={styles.timezone}>
      <label htmlFor={id} className={styles.timezoneLabel}>
        <Globe2 aria-hidden="true" />
        Time zone
      </label>
      <select
        id={id}
        className={styles.timezoneSelect}
        value={choice}
        disabled={disabled}
        aria-describedby={`${id}-hint`}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value={AUTO}>
          {automatic ? `Automatic (${timeZoneCity(automatic)})` : "Automatic (not detected)"}
        </option>
        {options.map((zone) => (
          <option key={zone} value={zone}>
            {timeZoneLabel(zone)}
          </option>
        ))}
      </select>
      <p id={`${id}-hint`} className={missing ? styles.warning : styles.hint}>
        {missing
          ? "We couldn't detect your time zone. Choose one so reminders can be sent."
          : "Reminders arrive around 9 AM in this time zone."}
      </p>
    </div>
  );
}

function Option({
  id,
  icon,
  title,
  description,
  checked,
  disabled,
  onChange,
  children,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  description: string;
  checked: boolean;
  disabled: boolean;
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
