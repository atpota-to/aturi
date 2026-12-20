import type { Metadata } from 'next';
import { pageMetadata } from '@/lib/pageMetadata';
import ContentPageView from '@/components/ContentPageView';
import { CONTACT_PAGE } from '@/lib/siteContent';
import { getSiteUrl } from '@/lib/config';

export const metadata: Metadata = pageMetadata({
  title: 'Contact · aturi.to',
  description: CONTACT_PAGE.description,
  canonical: `${getSiteUrl()}/contact`,
});

export default function ContactPage() {
  return <ContentPageView page={CONTACT_PAGE} />;
}
