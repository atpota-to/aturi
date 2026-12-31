import type { Metadata } from 'next';
import { pageMetadata } from '@/lib/pageMetadata';
import ContentPageView from '@/components/ContentPageView';
import { ABOUT_PAGE } from '@/lib/siteContent';
import { getSiteUrl } from '@/lib/config';

export const metadata: Metadata = pageMetadata({
  title: 'About · aturi.to',
  description: ABOUT_PAGE.description,
  canonical: `${getSiteUrl()}/about`,
});

export default function AboutPage() {
  return <ContentPageView page={ABOUT_PAGE} />;
}
