import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { GiftProfileImportPanel } from "@/components/self-profile/GiftProfileImportPanel";
import { getRecipientAvatarVisual } from "@/lib/recipientAvatar";
import { giftProfileAvatarPath } from "@/lib/selfProfileSharing";
import { getSharedGiftProfile } from "@/server/giftProfiles/sharedGiftProfiles";

// Always resolve the share token at request time: sharing can be turned off
// or the link regenerated at any moment, and nothing here may be cached.
export const dynamic = "force-dynamic";
export const revalidate = 0;

type PageProps = { params: Promise<{ shareToken: string }> };

// Deliberately generic: link previews must not reveal who shared the profile
// or anything they shared.
export const metadata: Metadata = {
  title: "A gift profile shared with you - GiftPerch",
  description:
    "Someone shared their GiftPerch gift profile with you. Open the link to see the details they chose to share.",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: { index: false, follow: false, noimageindex: true },
  },
  referrer: "no-referrer",
  openGraph: {
    title: "A gift profile shared with you",
    description: "Open the link to see the details they chose to share on GiftPerch.",
    siteName: "GiftPerch",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: "A gift profile shared with you",
    description: "Open the link to see the details they chose to share on GiftPerch.",
  },
};

export default async function SharedGiftProfilePage({ params }: PageProps) {
  const { shareToken } = await params;
  const lookup = await getSharedGiftProfile(shareToken);

  if (lookup.status === "unavailable") notFound();
  if (lookup.status === "error") {
    // Rendered by error.tsx as a temporary failure, distinct from a dead link.
    throw new Error("Shared gift profile is temporarily unavailable.");
  }

  const { profile } = lookup;
  const { firstName } = profile;
  const avatarUrl = profile.hasPhoto ? giftProfileAvatarPath(shareToken) : null;
  const avatar = getRecipientAvatarVisual({
    name: profile.name,
    avatar_url: avatarUrl,
    avatar_icon: profile.avatarIcon,
  });
  const hasDetails = Boolean(
    profile.interests.length ||
      profile.about ||
      profile.avoidances.length ||
      profile.birthdayLabel,
  );

  return (
    <article className="gp-ed-page">
      <div className="gp-ed-hero">
        <div className="gp-site-container py-12 sm:py-16 lg:py-20">
          <div className="gp-gift-layout">
            <header className="gp-gift-head">
              <p className="gp-ed-eyebrow gp-ed-eyebrow--rule">
                A gift profile shared with you
              </p>
              <div className="mt-7 flex flex-col gap-6 sm:flex-row sm:items-center sm:gap-7">
                <div className="gp-gift-avatar h-24 w-24 text-3xl sm:h-28 sm:w-28 sm:text-4xl">
                  {avatar.kind === "initials" ? (
                    <span aria-hidden="true">{avatar.text}</span>
                  ) : (
                    <Image
                      src={avatar.src}
                      alt={avatar.kind === "image" ? `${profile.name}’s photo` : ""}
                      width={112}
                      height={112}
                      unoptimized
                      className={
                        avatar.kind === "image"
                          ? "h-full w-full object-cover"
                          : "h-full w-full object-contain p-2"
                      }
                    />
                  )}
                </div>
                <h1 className="gp-ed-display gp-ed-display--article min-w-0 break-words text-gp-evergreen">
                  {firstName} shared a gift profile with you
                </h1>
              </div>
              <p className="mt-6 max-w-2xl text-lg leading-relaxed text-gp-evergreen/75">
                {hasDetails
                  ? `These are the interests and details ${firstName} chose to share to make choosing a gift a little easier.`
                  : `${firstName} hasn’t added any details yet. You can still add them to your recipients and fill in what you know.`}
              </p>
            </header>

            <aside className="gp-gift-action" aria-label={`Add ${firstName} to your recipients`}>
              <GiftProfileImportPanel
                shareToken={shareToken}
                profile={{
                  name: profile.name,
                  firstName,
                  avatarUrl,
                  avatarIcon: profile.avatarIcon,
                  interestCount: profile.interests.length,
                  avoidCount: profile.avoidances.length,
                  hasBirthday: Boolean(profile.birthdayLabel),
                  hasAbout: Boolean(profile.about),
                }}
              />
              <div className="mt-5 rounded-3xl border border-gp-evergreen/10 bg-white/70 p-6 text-sm leading-relaxed text-gp-evergreen/75">
                <p className="font-semibold text-gp-evergreen">What is GiftPerch?</p>
                <p className="mt-2">
                  GiftPerch keeps the people you shop for in one place, with
                  their interests, upcoming occasions, and gift ideas from
                  PerchPal, our AI gift assistant.
                </p>
              </div>
            </aside>

            {hasDetails ? (
              <div className="gp-gift-details">
                {profile.interests.length ? (
                  <section className="gp-gift-section" aria-labelledby="gift-interests">
                    <h2 id="gift-interests" className="gp-gift-section-title">
                      Interests
                    </h2>
                    <ul className="mt-4 flex flex-wrap gap-2.5">
                      {profile.interests.map((interest) => (
                        <li key={interest} className="gp-gift-chip">
                          {interest}
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}

                {profile.about ? (
                  <section className="gp-gift-section" aria-labelledby="gift-about">
                    <h2 id="gift-about" className="gp-gift-section-title">
                      A little more about {firstName}
                    </h2>
                    <p className="mt-4 max-w-2xl whitespace-pre-line break-words text-[1.0625rem] leading-8 text-gp-evergreen/80">
                      {profile.about}
                    </p>
                  </section>
                ) : null}

                {profile.avoidances.length ? (
                  <section className="gp-gift-section" aria-labelledby="gift-avoid">
                    <h2 id="gift-avoid" className="gp-gift-section-title">
                      Things to avoid
                    </h2>
                    <ul className="mt-4 flex flex-wrap gap-2.5">
                      {profile.avoidances.map((item) => (
                        <li key={item} className="gp-gift-chip gp-gift-chip--avoid">
                          {item}
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}

                {profile.birthdayLabel ? (
                  <section className="gp-gift-section" aria-labelledby="gift-birthday">
                    <h2 id="gift-birthday" className="gp-gift-section-title">
                      Birthday
                    </h2>
                    <p className="mt-3 text-[1.0625rem] text-gp-evergreen/80">
                      {profile.birthdayLabel}
                    </p>
                  </section>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}
