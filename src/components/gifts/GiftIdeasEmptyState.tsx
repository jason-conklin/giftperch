import Link from "next/link";
import { Gift, Heart, Sparkles, UserPlus, Users } from "lucide-react";
import { APP_GOLD_ACTION } from "@/components/ui/appActionStyles";
import styles from "./GiftIdeasEmptyState.module.css";

const STEPS = [
  { icon: UserPlus, title: "Add a recipient", text: "Who you're shopping for and your relationship." },
  { icon: Heart, title: "Share what they love", text: "Interests, favorites, and anything to avoid." },
  { icon: Sparkles, title: "Get gift ideas", text: "PerchPal matches ideas to real products." },
] as const;

/** Gift Ideas before any recipient exists: explains the flow and leads to creating one. */
export function GiftIdeasEmptyState() {
  return (
    <section className={styles.card} aria-labelledby="gift-ideas-empty-title">
      <span className={styles.icon} aria-hidden="true">
        <Users />
      </span>
      <h2 id="gift-ideas-empty-title" className={styles.title}>
        Add a recipient to get gift ideas
      </h2>
      <p className={styles.text}>
        PerchPal tailors every suggestion to a specific person. Create a recipient profile and
        personalized ideas will appear here.
      </p>
      <Link href="/recipients?new=1" className={`${APP_GOLD_ACTION} ${styles.cta}`}>
        <UserPlus aria-hidden="true" />
        Add Recipient
      </Link>

      <ol className={styles.steps} aria-label="How gift ideas work">
        {STEPS.map(({ icon: Icon, title, text }, index) => (
          <li key={title} className={styles.step}>
            <span className={styles.stepIcon} aria-hidden="true">
              <Icon />
            </span>
            <div>
              <p className={styles.stepTitle}>
                <span className={styles.stepNumber}>{index + 1}.</span> {title}
              </p>
              <p className={styles.stepText}>{text}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className={styles.footnote}>
        <Gift aria-hidden="true" />
        Already have someone in mind? It only takes a minute.
      </p>
    </section>
  );
}
