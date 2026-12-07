import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { KeepHyphenatedWords } from "@/components/marketing/KeepHyphenatedWords";
import {
  blogPosts,
  getBlogPost,
  getRelatedPosts,
  type BlogSection,
} from "@/lib/blogPosts";

type BlogPostPageProps = {
  params: Promise<{
    slug: string;
  }>;
};

export function generateStaticParams() {
  return blogPosts.map((post) => ({ slug: post.slug }));
}

export async function generateMetadata({
  params,
}: BlogPostPageProps): Promise<Metadata> {
  const { slug } = await params;
  const post = getBlogPost(slug);

  if (!post) {
    return { title: "Post not found - GiftPerch Journal" };
  }

  const title = `${post.title} - GiftPerch Journal`;
  const url = `/blog/${post.slug}`;

  return {
    title,
    description: post.description,
    alternates: { canonical: url },
    openGraph: {
      type: "article",
      title,
      description: post.description,
      url,
      siteName: "GiftPerch",
      images: [{ url: post.coverImage.src, alt: post.coverImage.alt }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description: post.description,
      images: [post.coverImage.src],
    },
  };
}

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

function ArrowLeft({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className={className}>
      <path
        d="M16 10H5m4.5-4.5L5 10l4.5 4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default async function BlogPostPage({ params }: BlogPostPageProps) {
  const { slug } = await params;
  const post = getBlogPost(slug);

  if (!post) {
    notFound();
  }

  const { meta, coverImage } = post;
  const related = getRelatedPosts(post.slug);

  return (
    <article className="gp-ed-page">
      <header className="gp-ed-hero">
        <div className="gp-site-container pb-10 pt-10 sm:pt-14 lg:pb-14 lg:pt-16">
          <nav aria-label="Breadcrumb">
            <ol className="flex flex-wrap items-center gap-2 text-sm font-medium text-gp-evergreen/60">
              <li>
                <Link href="/blog" className="gp-ed-crumb">
                  GiftPerch Journal
                </Link>
              </li>
              <li aria-hidden="true" className="text-gp-evergreen/30">
                /
              </li>
              <li className="text-gp-evergreen/80">{meta.category}</li>
            </ol>
          </nav>

          <div className="mt-8 grid gap-10 lg:mt-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-center lg:gap-14 xl:gap-20">
            <div>
              <h1 className="gp-ed-display gp-ed-display--article text-gp-evergreen">
                <KeepHyphenatedWords text={post.title} />
              </h1>
              <p className="mt-6 max-w-[38rem] text-lg leading-relaxed text-gp-evergreen/75 sm:text-xl">
                {post.intro}
              </p>
              <p className="gp-ed-meta mt-8">
                <span className="gp-ed-meta-category">{meta.category}</span>
                <span aria-hidden="true" className="gp-ed-meta-dot" />
                <span>{meta.readingTime}</span>
                <span aria-hidden="true" className="gp-ed-meta-dot" />
                <span>{meta.published}</span>
              </p>
            </div>

            <figure className="gp-ed-hero-figure">
              <div className="relative aspect-[3/2] w-full">
                <Image
                  src={coverImage.src}
                  alt={coverImage.alt}
                  fill
                  priority
                  className="object-cover"
                  sizes="(max-width: 1024px) 100vw, 46vw"
                />
              </div>
            </figure>
          </div>
        </div>
      </header>

      <div className="gp-site-container grid gap-12 pb-20 pt-12 sm:pt-16 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-16 xl:grid-cols-[minmax(0,1fr)_23rem] xl:gap-20">
        <div className="min-w-0">
          <ArticleBody sections={post.sections} />
          <div className="gp-ed-prose mt-14 border-t border-gp-evergreen/12 pt-8">
            <Link href="/blog" className="gp-ed-text-link">
              <ArrowLeft />
              Back to the Journal
            </Link>
          </div>
        </div>

        <aside className="lg:pt-1" aria-label="About GiftPerch">
          <div className="space-y-5 lg:sticky lg:top-28">
            <div className="gp-ed-aside-card">
              <div className="flex items-center gap-3">
                <Image
                  src="/giftperch_perchpal_front.png"
                  alt=""
                  width={48}
                  height={48}
                  className="h-11 w-11 rounded-full border border-gp-evergreen/10 object-cover"
                />
                <p className="gp-ed-eyebrow">About GiftPerch</p>
              </div>
              <p className="mt-4 text-[0.95rem] leading-relaxed text-gp-evergreen/75">
                GiftPerch helps you build living recipient profiles, track
                occasions, and lean on PerchPal for thoughtful gift ideas with
                context.
              </p>
              <Link href="/#product-tour" className="gp-ed-text-link mt-4">
                See how GiftPerch works
                <ArrowRight />
              </Link>
            </div>

            <div className="gp-ed-aside-card gp-ed-aside-card--dark">
              <p className="font-display text-2xl font-semibold leading-snug text-gp-cream">
                Ready to try GiftPerch?
              </p>
              <p className="mt-3 text-[0.95rem] leading-relaxed text-gp-cream/75">
                Create your account or log in to start building recipient
                profiles, budgets, and gift history.
              </p>
              <div className="mt-6 flex flex-col gap-3">
                <Link
                  href="/auth/signup"
                  className="gp-btn gp-btn--gold w-full"
                >
                  Sign up
                </Link>
                <Link
                  href="/auth/login"
                  className="inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-gp-cream/85 underline-offset-4 transition hover:text-gp-cream hover:underline"
                >
                  Already have an account? Log in
                  <ArrowRight />
                </Link>
              </div>
            </div>
          </div>
        </aside>
      </div>

      <section className="gp-ed-band" aria-labelledby="keep-reading-title">
        <div className="gp-site-container py-16 sm:py-20">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="gp-ed-eyebrow">Keep reading</p>
              <h2
                id="keep-reading-title"
                className="mt-3 font-display text-[clamp(1.85rem,3vw,2.6rem)] font-semibold leading-tight text-gp-evergreen"
              >
                More from the GiftPerch Journal
              </h2>
            </div>
            <Link href="/blog" className="gp-ed-text-link">
              Browse all articles
              <ArrowRight />
            </Link>
          </div>

          <div className="mt-10 grid gap-6 md:grid-cols-2 lg:gap-8">
            {related.map((item) => (
              <Link
                key={item.slug}
                href={`/blog/${item.slug}`}
                className="gp-ed-card gp-ed-card--row group"
              >
                <div className="gp-ed-card-media">
                  <Image
                    src={item.coverImage.src}
                    alt={item.coverImage.alt}
                    fill
                    className="object-cover transition duration-500 group-hover:scale-[1.03]"
                    sizes="(max-width: 640px) 100vw, (max-width: 1024px) 40vw, 18vw"
                  />
                </div>
                <div className="gp-ed-card-body justify-center">
                  <p className="gp-ed-meta">
                    <span className="gp-ed-meta-category">
                      {item.meta.category}
                    </span>
                    <span aria-hidden="true" className="gp-ed-meta-dot" />
                    <span>{item.meta.readingTime}</span>
                  </p>
                  <h3 className="font-display text-xl font-semibold leading-snug text-gp-evergreen sm:text-[1.4rem]">
                    <KeepHyphenatedWords text={item.title} />
                  </h3>
                  <span className="gp-ed-card-cta">
                    Read the article
                    <ArrowRight className="h-4 w-4 transition group-hover:translate-x-1" />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <ClosingCta />
    </article>
  );
}

function ArticleBody({ sections }: { sections: ReadonlyArray<BlogSection> }) {
  return (
    <div className="gp-ed-prose">
      {sections.map((section, index) => (
        <section key={section.heading}>
          <h2>{section.heading}</h2>
          {section.paragraphs.map((paragraph, paragraphIndex) => (
            <p key={`${section.heading}-${paragraphIndex}`}>{paragraph}</p>
          ))}

          {index === 1 ? <MidArticleCallout /> : null}
        </section>
      ))}
    </div>
  );
}

function MidArticleCallout() {
  return (
    <aside className="gp-ed-callout" aria-label="GiftPerch tip">
      <p className="gp-ed-callout-title">
        Want more thoughtful gifting workflows?
      </p>
      <p className="gp-ed-callout-text">
        GiftPerch keeps profiles, budgets, and gift history in one place so your
        future searches feel more personal.
      </p>
      <Link href="/auth/signup" className="gp-ed-text-link">
        Try GiftPerch
        <ArrowRight />
      </Link>
    </aside>
  );
}

function ClosingCta() {
  return (
    <section className="gp-ed-cta" aria-labelledby="article-cta-title">
      <div className="gp-site-container relative grid gap-8 py-16 sm:py-20 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-16">
        <div className="max-w-2xl">
          <p className="gp-ed-eyebrow gp-ed-eyebrow--light">
            Want more thoughtful gifting ideas?
          </p>
          <h2
            id="article-cta-title"
            className="mt-4 font-display text-[clamp(2rem,3.4vw,3rem)] font-semibold leading-[1.1] text-gp-cream"
          >
            Put these ideas to work for the people on your list.
          </h2>
          <p className="mt-4 text-lg leading-relaxed text-gp-cream/75">
            Explore GiftPerch or browse more articles from the Journal.
          </p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row lg:flex-col xl:flex-row">
          <Link href="/" className="gp-btn gp-btn--gold gp-btn--lg px-7">
            Explore GiftPerch features
          </Link>
          <Link href="/blog" className="gp-btn gp-ed-btn-outline gp-btn--lg px-7">
            Browse more articles
          </Link>
        </div>
      </div>
    </section>
  );
}
