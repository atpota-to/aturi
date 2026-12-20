import type { Metadata } from 'next';
import { toolBySlug } from './catalog';

/**
 * The link-card image for the tools, the hub and every tool page alike.
 * Named on each page because Next replaces a parent's `openGraph` with a
 * page's own rather than merging the two, so a page that sets its title
 * there and no image goes out with no image at all.
 */
export const TOOLS_OG_IMAGE = '/api/og/static?page=tools';

/**
 * Page metadata for a tool, read from its catalog entry so the tab title, the
 * hub tile and the link card all say the same thing.
 */
export function toolMetadata(slug: string): Metadata {
  const tool = toolBySlug(slug);
  const title = `${tool.title} · aturi.to`;
  return {
    title,
    description: tool.desc,
    openGraph: { title, description: tool.desc, type: 'website', images: [TOOLS_OG_IMAGE] },
    twitter: { card: 'summary_large_image', title, description: tool.desc, images: [TOOLS_OG_IMAGE] },
  };
}
