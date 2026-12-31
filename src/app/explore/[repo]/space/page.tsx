import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { encodeRepo } from '@/utils/atproto/urls';

type Params = { repo: string };

/**
 * The account's spaces are its repo page's Spaces tab now, beside its
 * collections, rather than a page of their own. This address stays because
 * links to it are out in the world (share links, release notes, the
 * breadcrumbs of older pages), and it sends them there.
 *
 * Temporary rather than permanent: a browser caches a 308 for good, and the
 * tab's address is not one this route should promise forever.
 *
 * `follow: false` for the short life of the response: an account's spaces
 * address is the start of the permissioned-data tree, which robots.ts keeps
 * crawlers out of as well.
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function ExploreSpacesPage({ params }: { params: Promise<Params> }) {
  const { repo } = await params;
  redirect(`/explore/${encodeRepo(decodeURIComponent(repo))}?tab=spaces`);
}
