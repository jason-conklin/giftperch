"use client";

import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  RECIPIENT_PET_TYPES,
  RECIPIENT_RELATIONSHIPS,
} from "@/components/recipients/recipientFormOptions";
import { useSupabaseSession } from "@/lib/hooks/useSupabaseSession";
import { getRecipientAvatarVisual } from "@/lib/recipientAvatar";
import { validateRecipientBudgets } from "@/lib/recipientRecommendationContext";
import { buildAuthHref } from "@/lib/safeRedirect";
import { giftProfileSharePath } from "@/lib/selfProfileSharing";

export type GiftProfileImportSummary = {
  name: string;
  firstName: string;
  avatarUrl: string | null;
  avatarIcon: string | null;
  interestCount: number;
  avoidCount: number;
  hasBirthday: boolean;
  hasAbout: boolean;
};

type Props = { shareToken: string; profile: GiftProfileImportSummary };

type ImportStatus = {
  isOwnProfile: boolean;
  existingRecipient: { id: string; name: string } | null;
  nameMatches: { id: string; name: string }[];
};

type Phase =
  | { kind: "idle" }
  | { kind: "confirm" }
  | { kind: "success"; recipientId: string; recipientName: string; alreadyImported: boolean };

type FormState = {
  relationship: string;
  customRelationship: string;
  petType: string;
  giftBudgetMin: string;
  giftBudgetMax: string;
  annualBudget: string;
};

const EMPTY_FORM: FormState = {
  relationship: "",
  customRelationship: "",
  petType: "",
  giftBudgetMin: "",
  giftBudgetMax: "",
  annualBudget: "",
};

async function fetchImportStatus(
  shareToken: string,
  accessToken: string,
): Promise<{ kind: "ok"; data: ImportStatus } | { kind: "unavailable" } | { kind: "error" }> {
  try {
    const response = await fetch(`/api/gift-profiles/${encodeURIComponent(shareToken)}/import`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });
    if (response.status === 404) return { kind: "unavailable" };
    if (!response.ok) return { kind: "error" };
    return { kind: "ok", data: (await response.json()) as ImportStatus };
  } catch {
    return { kind: "error" };
  }
}

function pluralize(count: number, singular: string, plural: string) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function summarize(profile: GiftProfileImportSummary) {
  const parts: string[] = [];
  if (profile.interestCount) parts.push(pluralize(profile.interestCount, "interest", "interests"));
  if (profile.avoidCount) parts.push(pluralize(profile.avoidCount, "thing to avoid", "things to avoid"));
  if (profile.hasBirthday) parts.push("birthday (month and day)");
  if (profile.hasAbout) parts.push("notes");
  if (!parts.length) return "Just their name for now. You can add details after.";
  const list = parts.length > 1
    ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`
    : parts[0];
  return `Includes ${list}.`;
}

function Avatar({ profile, size }: { profile: GiftProfileImportSummary; size: number }) {
  const visual = getRecipientAvatarVisual({
    name: profile.name,
    avatar_url: profile.avatarUrl,
    avatar_icon: profile.avatarIcon,
  });
  return (
    <span
      className="gp-gift-avatar text-base"
      style={{ width: size, height: size, borderWidth: 2 }}
      aria-hidden="true"
    >
      {visual.kind === "initials" ? (
        visual.text
      ) : (
        <Image
          src={visual.src}
          alt=""
          width={size}
          height={size}
          unoptimized
          className={visual.kind === "image" ? "h-full w-full object-cover" : "h-full w-full object-contain p-1"}
        />
      )}
    </span>
  );
}

export function GiftProfileImportPanel({ shareToken, profile }: Props) {
  const { status, session } = useSupabaseSession();
  const accessToken = session?.access_token ?? null;
  const { firstName } = profile;
  const formId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Set when someone returns from sign up / log in via `?import=1`. It only
  // reopens the confirmation step; nothing is created until they confirm.
  // Read through the router: after a client-side redirect from the auth pages
  // this component renders before window.location reflects the new URL.
  const searchParams = useSearchParams();
  const [resumeImport] = useState(() => searchParams?.get("import") === "1");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [importStatus, setImportStatus] = useState<ImportStatus | null>(null);
  const [statusError, setStatusError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [showAuthChoice, setShowAuthChoice] = useState(false);
  const [resumeDismissed, setResumeDismissed] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [showBudget, setShowBudget] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  const returnPath = `${giftProfileSharePath(shareToken)}?import=1`;
  const authChoiceVisible = showAuthChoice || resumeImport;
  const eligibleToImport = Boolean(
    importStatus && !importStatus.isOwnProfile && !importStatus.existingRecipient,
  );
  const effectivePhase: Phase =
    phase.kind === "idle" && resumeImport && !resumeDismissed && eligibleToImport
      ? { kind: "confirm" }
      : phase;

  useEffect(() => {
    if (status !== "authenticated" || !accessToken) return;
    let active = true;
    void fetchImportStatus(shareToken, accessToken).then((result) => {
      if (!active) return;
      if (result.kind === "unavailable") {
        setUnavailable(true);
      } else if (result.kind === "ok") {
        setImportStatus(result.data);
      } else {
        setStatusError("We couldn’t check your recipients. You can still continue.");
        setImportStatus({ isOwnProfile: false, existingRecipient: null, nameMatches: [] });
      }
    });
    return () => {
      active = false;
    };
  }, [accessToken, shareToken, status]);

  // Drop `?import=1` from the address bar once it has been read, so a
  // refresh or a shared copy of the URL doesn't reopen the confirmation.
  useEffect(() => {
    if (!resumeImport) return;
    const params = new URLSearchParams(window.location.search);
    params.delete("import");
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }, [resumeImport]);

  useEffect(() => {
    if (effectivePhase.kind !== "idle") headingRef.current?.focus();
  }, [effectivePhase.kind]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!accessToken) return;
    const relationship =
      form.relationship === "Other" ? form.customRelationship.trim() : form.relationship;
    if (form.relationship === "Other" && !relationship) {
      setFormError("Enter how you know them, or choose a relationship.");
      return;
    }
    if (relationship.length > 60) {
      setFormError("Relationship must be 60 characters or fewer.");
      return;
    }
    if (form.relationship === "Pet" && !form.petType) {
      setFormError("Choose a pet type.");
      return;
    }
    const budgets = validateRecipientBudgets({
      minimum: form.giftBudgetMin,
      maximum: form.giftBudgetMax,
      annual: form.annualBudget,
    });
    if (budgets.error) {
      setFormError(budgets.error);
      return;
    }

    setSubmitting(true);
    setFormError("");
    try {
      const response = await fetch(`/api/gift-profiles/${encodeURIComponent(shareToken)}/import`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          relationship: relationship || null,
          petType: form.relationship === "Pet" ? form.petType : null,
          giftBudgetMin: budgets.minimum,
          giftBudgetMax: budgets.maximum,
          annualBudget: budgets.annual,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        recipientId?: string;
        recipientName?: string;
        alreadyImported?: boolean;
        error?: string;
        code?: string;
      };
      if (response.status === 404) {
        setUnavailable(true);
        return;
      }
      if (!response.ok || !payload.recipientId) {
        setFormError(payload.error ?? `We couldn’t add ${firstName} right now. Please try again.`);
        return;
      }
      setPhase({
        kind: "success",
        recipientId: payload.recipientId,
        recipientName: payload.recipientName ?? profile.name,
        alreadyImported: Boolean(payload.alreadyImported),
      });
    } catch {
      setFormError(`We couldn’t add ${firstName} right now. Check your connection and try again.`);
    } finally {
      setSubmitting(false);
    }
  };

  const cta = `Add ${firstName} to my recipients`;

  if (unavailable) {
    return (
      <div className="gp-gift-panel" role="status">
        <h2 className="font-[family-name:var(--font-display)] text-2xl font-semibold text-gp-evergreen">
          This gift profile is no longer available.
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-gp-evergreen/75">
          The person who shared it may have changed the link or turned off sharing. Ask them for a new link.
        </p>
      </div>
    );
  }

  if (effectivePhase.kind === "success") {
    const recipientLabel = effectivePhase.recipientName;
    return (
      <div className="gp-gift-panel" role="status" aria-live="polite">
        <div className="flex items-center gap-4">
          <Avatar profile={profile} size={56} />
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="min-w-0 break-words font-[family-name:var(--font-display)] text-2xl font-semibold leading-tight text-gp-evergreen focus:outline-none"
          >
            {effectivePhase.alreadyImported
              ? `${recipientLabel} is already in your recipients`
              : `${recipientLabel} has been added to your recipients`}
          </h2>
        </div>
        <p className="mt-4 text-sm leading-relaxed text-gp-evergreen/75">
          {effectivePhase.alreadyImported
            ? "You added this profile before, so we didn’t create a duplicate."
            : `This is your own copy. Edit it anytime. Your changes won’t affect ${firstName}’s profile.`}
        </p>
        <div className="mt-6 flex flex-col gap-3">
          <Link
            href={`/gifts?recipientId=${encodeURIComponent(effectivePhase.recipientId)}`}
            className="gp-btn gp-btn--gold gp-btn--md w-full justify-center"
          >
            Generate gift ideas
          </Link>
          <Link
            href={`/recipients?recipient=${encodeURIComponent(effectivePhase.recipientId)}`}
            className="gp-btn gp-btn--secondary gp-btn--md w-full justify-center"
          >
            View or edit {firstName}
          </Link>
          <Link
            href="/recipients"
            className="text-center text-sm font-semibold text-gp-evergreen underline-offset-4 hover:underline"
          >
            Go to recipients
          </Link>
        </div>
      </div>
    );
  }

  if (status === "loading" || (status === "authenticated" && !importStatus)) {
    return (
      <div className="gp-gift-panel" aria-busy="true">
        <p className="text-sm text-gp-evergreen/70">Checking your account…</p>
        <div className="mt-4 h-11 w-full animate-pulse rounded-full bg-gp-evergreen/10 motion-reduce:animate-none" />
      </div>
    );
  }

  if (status === "unauthenticated") {
    return (
      <div className="gp-gift-panel">
        <h2 className="font-[family-name:var(--font-display)] text-2xl font-semibold leading-tight text-gp-evergreen">
          Save {firstName}’s profile
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-gp-evergreen/75">
          Add {firstName} to your GiftPerch recipients to keep these details handy and get gift ideas when an occasion comes up.
        </p>
        {authChoiceVisible ? (
          <div className="mt-6 space-y-3" role="group" aria-label="Continue with a GiftPerch account">
            <p className="text-sm font-semibold text-gp-evergreen">
              Create a free account or log in to continue. You’ll come right back here.
            </p>
            <Link
              href={buildAuthHref("signup", returnPath)}
              className="gp-btn gp-btn--gold gp-btn--md w-full justify-center"
            >
              Create a free account
            </Link>
            <Link
              href={buildAuthHref("login", returnPath)}
              className="gp-btn gp-btn--secondary gp-btn--md w-full justify-center"
            >
              Log in
            </Link>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowAuthChoice(true)}
            className="gp-btn gp-btn--gold gp-btn--md mt-6 w-full justify-center"
          >
            {cta}
          </button>
        )}
      </div>
    );
  }

  if (importStatus?.isOwnProfile) {
    return (
      <div className="gp-gift-panel">
        <h2 className="font-[family-name:var(--font-display)] text-2xl font-semibold leading-tight text-gp-evergreen">
          This is your gift profile
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-gp-evergreen/75">
          This is how it looks to people you share it with. Update what you share or manage your link in Settings.
        </p>
        <Link href="/settings#gift-profile" className="gp-btn gp-btn--secondary gp-btn--md mt-6 w-full justify-center">
          Manage your gift profile
        </Link>
      </div>
    );
  }

  if (importStatus?.existingRecipient) {
    const existing = importStatus.existingRecipient;
    return (
      <div className="gp-gift-panel">
        <h2 className="font-[family-name:var(--font-display)] text-2xl font-semibold leading-tight text-gp-evergreen">
          {existing.name} is already in your recipients
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-gp-evergreen/75">
          You added this profile before. Your copy is yours to edit.
        </p>
        <div className="mt-6 flex flex-col gap-3">
          <Link
            href={`/gifts?recipientId=${encodeURIComponent(existing.id)}`}
            className="gp-btn gp-btn--gold gp-btn--md w-full justify-center"
          >
            Generate gift ideas
          </Link>
          <Link
            href={`/recipients?recipient=${encodeURIComponent(existing.id)}`}
            className="gp-btn gp-btn--secondary gp-btn--md w-full justify-center"
          >
            View or edit {firstName}
          </Link>
        </div>
      </div>
    );
  }

  if (effectivePhase.kind === "idle") {
    return (
      <div className="gp-gift-panel">
        <h2 className="font-[family-name:var(--font-display)] text-2xl font-semibold leading-tight text-gp-evergreen">
          Save {firstName}’s profile
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-gp-evergreen/75">
          Add {firstName} to your recipients to keep these details handy and get gift ideas when an occasion comes up.
        </p>
        <button
          type="button"
          onClick={() => setPhase({ kind: "confirm" })}
          className="gp-btn gp-btn--gold gp-btn--md mt-6 w-full justify-center"
        >
          {cta}
        </button>
      </div>
    );
  }

  const nameMatch = importStatus?.nameMatches[0];

  return (
    <form className="gp-gift-panel" onSubmit={handleSubmit} aria-labelledby={`${formId}-title`} noValidate>
      <div className="flex items-center gap-4">
        <Avatar profile={profile} size={56} />
        <div className="min-w-0">
          <h2
            id={`${formId}-title`}
            ref={headingRef}
            tabIndex={-1}
            className="break-words font-[family-name:var(--font-display)] text-2xl font-semibold leading-tight text-gp-evergreen focus:outline-none"
          >
            Add {profile.name}
          </h2>
          <p className="mt-1 text-sm text-gp-evergreen/70">{summarize(profile)}</p>
        </div>
      </div>

      {nameMatch ? (
        <p className="mt-5 rounded-2xl border border-gp-gold/50 bg-[#fbf1d6] px-4 py-3 text-sm leading-relaxed text-gp-evergreen">
          You already have a recipient named {nameMatch.name}. Adding this profile creates a separate recipient.
        </p>
      ) : null}

      <div className="mt-6 space-y-4">
        <label className="gp-gift-field">
          How do you know {firstName}?
          <select
            className="gp-input"
            value={form.relationship}
            onChange={(event) => {
              const value = event.target.value;
              setForm((current) => ({
                ...current,
                relationship: value,
                customRelationship: value === "Other" ? current.customRelationship : "",
                petType: value === "Pet" ? current.petType : "",
              }));
            }}
          >
            <option value="">Choose later</option>
            {RECIPIENT_RELATIONSHIPS.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
            <option value="Other">Other</option>
          </select>
        </label>
        {form.relationship === "Other" ? (
          <label className="gp-gift-field">
            Relationship
            <input
              className="gp-input"
              maxLength={60}
              value={form.customRelationship}
              onChange={(event) => setForm((current) => ({ ...current, customRelationship: event.target.value }))}
            />
          </label>
        ) : null}
        {form.relationship === "Pet" ? (
          <label className="gp-gift-field">
            Pet type
            <select
              className="gp-input"
              value={form.petType}
              onChange={(event) => setForm((current) => ({ ...current, petType: event.target.value }))}
            >
              <option value="">Select pet type</option>
              {RECIPIENT_PET_TYPES.map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </select>
          </label>
        ) : null}

        {showBudget ? (
          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-gp-evergreen">Budget (optional)</legend>
            <div className="grid grid-cols-2 gap-3">
              <label className="gp-gift-field">
                Min per gift
                <input
                  className="gp-input"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  value={form.giftBudgetMin}
                  onChange={(event) => setForm((current) => ({ ...current, giftBudgetMin: event.target.value }))}
                />
              </label>
              <label className="gp-gift-field">
                Max per gift
                <input
                  className="gp-input"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  value={form.giftBudgetMax}
                  onChange={(event) => setForm((current) => ({ ...current, giftBudgetMax: event.target.value }))}
                />
              </label>
            </div>
            <label className="gp-gift-field">
              Annual budget
              <input
                className="gp-input"
                type="number"
                inputMode="decimal"
                min="0"
                value={form.annualBudget}
                onChange={(event) => setForm((current) => ({ ...current, annualBudget: event.target.value }))}
              />
            </label>
          </fieldset>
        ) : (
          <button
            type="button"
            onClick={() => setShowBudget(true)}
            className="text-sm font-semibold text-gp-evergreen underline underline-offset-4"
          >
            Add a budget (optional)
          </button>
        )}
      </div>

      <p className="mt-5 text-sm leading-relaxed text-gp-evergreen/70">
        This creates your own copy of {firstName}’s profile. You can edit it anytime, and your changes won’t affect {firstName}’s profile.
      </p>

      {statusError ? <p className="mt-3 text-sm text-gp-evergreen/70">{statusError}</p> : null}
      {formError ? (
        <p role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-2.5 text-sm text-red-700">
          {formError}
        </p>
      ) : null}

      <div className="mt-6 flex flex-col gap-3">
        <button
          type="submit"
          disabled={submitting}
          aria-busy={submitting}
          className="gp-btn gp-btn--gold gp-btn--md w-full justify-center disabled:cursor-not-allowed disabled:opacity-70"
        >
          {submitting ? `Adding ${firstName}…` : cta}
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={() => {
            setPhase({ kind: "idle" });
            setResumeDismissed(true);
            setFormError("");
          }}
          className="gp-btn gp-btn--ghost gp-btn--md w-full justify-center"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
