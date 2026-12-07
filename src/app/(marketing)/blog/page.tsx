import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { KeepHyphenatedWords } from "@/components/marketing/KeepHyphenatedWords";
import { blogPosts, type BlogPost } from "@/lib/blogPosts";

export const metadata: Metadata = {
  title: "GiftPerch - Blog",
};

function ArrowRight({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className={className}>
      <path
        d="M4 10h11m-4.5-4.5L15 10l-4.5 4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PostMeta({ post }: { post: BlogPost }) {
  return (
    <p className="gp-ed-meta">
      <span className="gp-ed-meta-category">{post.meta.category}</span>
      <span aria-hidden="true" className="gp-ed-meta-dot" />
      <span>{post.meta.readingTime}</span>
    </p>
  );
}

function FeaturedPostCard({ post }: { post: BlogPost }) {
  return (
    <Link
      href={`/blog/${post.slug}`}
      className="gp-ed-card gp-ed-card--featured group"
    >
      <div className="gp-ed-card-media">
        <Image
          src={post.coverImage.src}
          alt={post.coverImage.alt}
          fill
          priority
          className="object-cover transition duration-500 group-hover:scale-[1.025]"
          sizes="(max-width: 1024px) 100vw, 56vw"
        />
      </div>
      <div className="gp-ed-card-body lg:justify-center lg:px-12 lg:py-12 xl:px-14">
        <p className="gp-ed-eyebrow">Featured story</p>
        <h2 className="font-display text-[clamp(1.85rem,2.6vw,2.75rem)] font-semibold leading-[1.1] tracking-[-0.01em] text-gp-evergreen">
          <KeepHyphenatedWords text={post.title} />
        </h2>
        <p className="text-lg leading-relaxed text-gp-evergreen/75">
          {post.description}
        </p>
        <PostMeta post={post} />
        <span className="gp-ed-card-cta">
          Read the article
          <ArrowRight className="h-4 w-4 transition group-hover:translate-x-1" />
        </span>
      </div>
    </Link>
  );
}

function PostCard({ post }: { post: BlogPost }) {
  return (
    <Link href={`/blog/${post.slug}`} className="gp-ed-card group h-full">
      <div className="gp-ed-card-media">
        <Image
          src={post.coverImage.src}
          alt={post.coverImage.alt}
          fill
          className="object-cover transition duration-500 group-hover:scale-[1.025]"
          sizes="(max-width: 768px) 100vw, (max-width: 1280px) 50vw, 33vw"
        />
      </div>
      <div className="gp-ed-card-body flex-1">
        <PostMeta post={post} />
        <h2 className="font-display text-[1.6rem] font-semibold leading-[1.18] text-gp-evergreen sm:text-[1.75rem]">
          <KeepHyphenatedWords text={post.title} />
        </h2>
        <p className="text-base leading-relaxed text-gp-evergreen/75">
          {post.description}
        </p>
        <span className="gp-ed-card-cta mt-auto">
          Read the article
          <ArrowRight className="h-4 w-4 transition group-hover:translate-x-1" />
        </span>
      </div>
    </Link>
  );
}

export default function BlogIndexPage() {
  const [featured, ...rest] = blogPosts;
  const categories = Array.from(
    new Set(blogPosts.map((post) => post.meta.category)),
  );
  const restGridClass =
    rest.length >= 3 ? "md:grid-cols-2 xl:grid-cols-3" : "md:grid-cols-2";

  return (
    <div className="gp-ed-page">
      <section className="gp-ed-hero" aria-labelledby="journal-title">
        <div className="gp-site-container grid gap-10 pb-12 pt-14 sm:pt-20 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:items-end lg:gap-16 lg:pb-16 lg:pt-24">
          <div>
            <p className="gp-ed-eyebrow gp-ed-eyebrow--rule">
              GiftPerch Journal
            </p>
            <h1
              id="journal-title"
              className="gp-ed-display mt-5 max-w-[16ch] text-gp-evergreen"
            >
              Stories about thoughtful gifting
            </h1>
          </div>
          <div className="space-y-6 lg:pb-3">
            <p className="text-lg leading-relaxed text-gp-evergreen/75 sm:text-xl">
              Practical ideas, PerchPal workflows, and the habits that keep
              gifting personal—even when life gets busy.
            </p>
            <ul
              className="flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium text-gp-evergreen/65"
              aria-label="Topics covered"
            >
              {categories.map((category) => (
                <li key={category} className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-[#c49a3f]"
                  />
                  {category}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section
        aria-label="Articles"
        className="gp-site-container pb-20 pt-2 sm:pb-24 lg:pb-28"
      >
        {featured ? <FeaturedPostCard post={featured} /> : null}

        {rest.length > 0 ? (
          <>
            <div className="mt-16 flex items-center gap-5 sm:mt-20">
              <h2 className="gp-ed-eyebrow shrink-0">More from the Journal</h2>
              <span aria-hidden="true" className="h-px flex-1 bg-gp-evergreen/12" />
            </div>
            <div className={`mt-8 grid gap-6 lg:gap-8 ${restGridClass}`}>
              {rest.map((post) => (
                <PostCard key={post.slug} post={post} />
              ))}
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}
