import type { Metadata } from 'next';

/** The site's default link card (the root layout uses the same image). */
const DEFAULT_IMAGE = { url: '/og-images/aturi-home.png', width: 1200, height: 630 };

/**
 * Metadata for a page whose link card is the site's default image under the
 * page's own title.
 *
 * Next merges metadata one level deep: a page that sets `openGraph` replaces
 * the root layout's whole `openGraph`, images included, while leaving the
 * root's `twitter` in place. So a page that set only an Open Graph title went
 * out with no image on most sites and with the home page's title and image on
 * the ones that read Twitter's tags. This sets both, together.
 */
export function pageMetadata({
  title,
  description,
  canonical,
}: {
  title: string;
  description: string;
  canonical?: string;
}): Metadata {
  return {
    title,
    description,
    ...(canonical ? { alternates: { canonical } } : {}),
    openGraph: {
      title,
      description,
      type: 'website',
      ...(canonical ? { url: canonical } : {}),
      images: [DEFAULT_IMAGE],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [DEFAULT_IMAGE.url],
    },
  };
}
