/**
 * GiftPerch Journal content.
 *
 * Single source of truth for the public blog listing (/blog) and article
 * pages (/blog/[slug]). Add new articles to the end of `blogPosts`; the
 * listing treats the first entry as the featured story and lays out the
 * rest in a responsive grid, so no layout changes are needed.
 */

export type BlogSection = {
  heading: string;
  paragraphs: ReadonlyArray<string>;
};

export type BlogPost = {
  slug: string;
  title: string;
  /** Short summary used on the Journal listing cards. */
  description: string;
  /** Standfirst shown under the article title. */
  intro: string;
  meta: {
    published: string;
    readingTime: string;
    category: string;
  };
  coverImage: {
    src: string;
    alt: string;
  };
  sections: ReadonlyArray<BlogSection>;
};

export const blogPosts: ReadonlyArray<BlogPost> = [
  {
    slug: "ai-gift-generator-for-hard-to-shop-for-people",
    title: "AI gift generator for hard-to-shop-for people",
    description:
      "How GiftPerch helps with people who are impossible to shop for, using AI and profiles.",
    intro:
      'When someone shrugs and says "I do not need anything," GiftPerch pairs your profile data with PerchPal so the search still feels thoughtful.',
    meta: {
      published: "Updated 2025",
      readingTime: "4 min read",
      category: "Thoughtful gifting",
    },
    coverImage: {
      src: "/blog/ai-gift-generator-hero.png",
      alt: "Illustration of the GiftPerch bird and a gift box surrounded by abstract icons representing different hobbies, symbolizing AI-powered gift ideas.",
    },
    sections: [
      {
        heading: "Capture the clues hiding in conversations",
        paragraphs: [
          'Log the things your recipient casually mentions — travel plans, materials they dislike, boutiques they follow, or the classic "please do not get me another scarf" warning.',
          "Profiles hold more than demographics. Add context like recent life changes, budget comfort zones, and any past wins or misses so PerchPal keeps suggestions grounded in reality.",
        ],
      },
      {
        heading: "Let PerchPal remix context with AI",
        paragraphs: [
          "When you request ideas, PerchPal blends those notes with seasonal cues and gift history to avoid the copy-and-paste lists you might get from a generic chatbot.",
          'Each recommendation includes a short rationale so you can instantly see why a book bundle, workshop, or experience matches that "impossible" person.',
        ],
      },
      {
        heading: "Close the loop with gift history",
        paragraphs: [
          "Log what you actually purchased and how it landed. That feedback feeds directly into future PerchPal prompts so it never suggests the same dud twice.",
          "Save any standout idea to resurface when someone asks what to buy them.",
        ],
      },
    ],
  },
  {
    slug: "gift-ideas-for-busy-professionals",
    title: "Gift ideas for busy professionals",
    description:
      "What to buy for the friend or partner whose calendar is always packed — without falling back on the usual go-tos.",
    intro:
      "Your most overbooked friends crave gifts that feel restorative or that upgrade their daily systems. These themes keep utility and delight balanced.",
    meta: {
      published: "Updated 2025",
      readingTime: "3 min read",
      category: "Practical gifting",
    },
    coverImage: {
      src: "/blog/gifts-for-busy-professionals-hero.png",
      alt: "Illustration of a laptop, calendar, coffee cup, and gift box on a tidy desk, representing thoughtful gifts for busy professionals.",
    },
    sections: [
      {
        heading: "Design gifts that create breathing room",
        paragraphs: [
          "PerchPal loves recommending cozy rituals: curated tea flights, guided journaling kits, or memberships that pre-plan dinner for hectic weeks.",
          "Think experiences that force them to pause — sound bath passes, float therapy, or even a housekeeping credit bundled with a personal note.",
        ],
      },
      {
        heading: "Upgrade their everyday tools",
        paragraphs: [
          "Smart travel organizers, weighted pens, or premium laptop stands give utilitarian items a glow-up without feeling generic.",
          'Pair each idea with personal context ("he is on red-eyes twice a month") inside GiftPerch so PerchPal understands why that recommendation mattered.',
        ],
      },
      {
        heading: "Document reactions for the next crunch season",
        paragraphs: [
          'After gifting, record what sparked joy and what missed. Busy people rarely have time to elaborate, so jot down even the smallest "this was perfect" DM.',
          "The next time you ask PerchPal for ideas, it will lean on that feedback to keep the streak going.",
        ],
      },
    ],
  },
  {
    slug: "how-to-use-recipient-profiles-to-avoid-bad-gifts",
    title: "How to use recipient profiles to avoid bad gifts",
    description:
      "Make GiftPerch your gift CRM by logging budgets, misfires, and hints so you never repeat mistakes.",
    intro:
      "Recipient profiles are your mini gift CRM. The more details you capture, the easier it becomes to dodge repeat misfires.",
    meta: {
      published: "Updated 2025",
      readingTime: "3 min read",
      category: "Recipient profiles",
    },
    coverImage: {
      src: "/blog/recipient-profiles-hero.png",
      alt: "Stylized cards with profile avatars, tags, and gift icons arranged like a simple CRM board, representing GiftPerch recipient profiles.",
    },
    sections: [
      {
        heading: "Log intel right after conversations",
        paragraphs: [
          "When someone mentions a new brand or trip, open GiftPerch and add it immediately before the memory fades.",
          "Over time you will build a searchable log of likes, dislikes, and hints so you never rely on guesswork.",
        ],
      },
      {
        heading: "Track budgets, sizes, and interests",
        paragraphs: [
          "Budgets are not just dollar signs — they tell PerchPal how bold or safe it should go. Record min and max ranges plus annual spend so the AI respects financial comfort.",
          'Add shoe sizes, allergies, or "never again" items. Future you (or a partner logging in) will be grateful.',
        ],
      },
      {
        heading: "Share context with collaborators",
        paragraphs: [
          "Share your own GiftPerch profile link so siblings, partners, or teammates can import your interests, birthday, and things to avoid into their own recipient lists.",
          "When everyone starts from the same details, the chances of duplicate or awkward gifts drop dramatically.",
        ],
      },
    ],
  },
];

export function getBlogPost(slug: string): BlogPost | undefined {
  return blogPosts.find((post) => post.slug === slug);
}

export function getRelatedPosts(slug: string, limit = 2): BlogPost[] {
  return blogPosts.filter((post) => post.slug !== slug).slice(0, limit);
}
