"use client";

import Image from "next/image";
import { forwardRef } from "react";
import { Pencil, Plus } from "lucide-react";
import { APP_GOLD_ACTION } from "@/components/ui/appActionStyles";
import { getRecipientInitials } from "@/lib/recipientAvatar";
import { RECIPIENT_AVATARS } from "@/components/recipients/recipientFormOptions";
import { formatBirthdayMonthDay } from "@/lib/selfProfileSharing";
import styles from "./GiftProfileSummary.module.css";
import { summarizeInterests } from "./giftProfileSummaryModel";

type SummaryProps = {
  name: string;
  birthday: string | null;
  avatarUrl: string | null;
  avatarIcon: string | null;
  interests: ReadonlyArray<string>;
  onEdit: () => void;
};

/** The saved gift profile at a glance, with a single way into the editor. */
export const GiftProfileSummary = forwardRef<HTMLButtonElement, SummaryProps>(
  function GiftProfileSummary({ name, birthday, avatarUrl, avatarIcon, interests, onEdit }, editRef) {
    const preset = RECIPIENT_AVATARS.find((avatar) => avatar.key === avatarIcon);
    const birthdayLabel = formatBirthdayMonthDay(birthday);
    const { visible, hidden } = summarizeInterests(interests);

    return (
      <div className={styles.summary}>
        <span className={styles.avatar}>
          {avatarUrl ? (
            <Image src={avatarUrl} alt="" width={56} height={56} unoptimized />
          ) : preset ? (
            <Image src={preset.src} alt="" width={46} height={46} unoptimized className={styles.preset} />
          ) : (
            <span aria-hidden="true">{getRecipientInitials(name)}</span>
          )}
        </span>
        <div className={styles.identity}>
          <p className={styles.name}>{name}</p>
          <p className={styles.meta}>
            {birthdayLabel ? `Birthday ${birthdayLabel}` : "No birthday added"}
          </p>
          {visible.length ? (
            <ul className={styles.chips} aria-label="Interests">
              {visible.map((label) => (
                <li key={label} className={styles.chip}>{label}</li>
              ))}
              {hidden ? (
                <li className={styles.more} aria-label={`${hidden} more interests`}>+{hidden} more</li>
              ) : null}
            </ul>
          ) : (
            <p className={styles.meta}>No interests added yet</p>
          )}
        </div>
        <button ref={editRef} type="button" className={`${APP_GOLD_ACTION} ${styles.edit}`} onClick={onEdit}>
          <Pencil aria-hidden="true" />
          Edit profile
        </button>
      </div>
    );
  },
);

/** Shown before a gift profile exists. Creating one never turns sharing on. */
export const GiftProfileEmpty = forwardRef<HTMLButtonElement, { onCreate: () => void }>(
  function GiftProfileEmpty({ onCreate }, createRef) {
    return (
      <div className={styles.empty}>
        <p>
          Add your interests, helpful details, and anything you would rather avoid. You decide
          separately whether to share it.
        </p>
        <button ref={createRef} type="button" className={`${APP_GOLD_ACTION} ${styles.edit}`} onClick={onCreate}>
          <Plus aria-hidden="true" />
          Create profile
        </button>
      </div>
    );
  },
);

export const giftProfileRevealClass = styles.reveal;
