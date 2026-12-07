import Link from "next/link";

export default function BlogPostNotFound() {
  return (
    <section className="gp-ed-page">
      <div className="gp-ed-hero">
        <div className="gp-site-container space-y-5 py-24 sm:py-28">
          <p className="gp-ed-eyebrow gp-ed-eyebrow--rule">GiftPerch Journal</p>
          <h1 className="gp-ed-display text-gp-evergreen">Post not found</h1>
          <p className="max-w-xl text-lg leading-relaxed text-gp-evergreen/75">
            We couldn&rsquo;t find that article. Browse the Journal for more
            GiftPerch stories and ideas.
          </p>
          <Link href="/blog" className="gp-ed-text-link">
            <svg viewBox="0 0 20 20" aria-hidden="true" className="h-4 w-4">
              <path
                d="M16 10H5m4.5-4.5L5 10l4.5 4.5"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.7}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Return to the GiftPerch Journal
          </Link>
        </div>
      </div>
    </section>
  );
}
