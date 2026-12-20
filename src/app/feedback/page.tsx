import type { Metadata } from 'next';
import { pageMetadata } from '@/lib/pageMetadata';
import FeedbackBoard from '@/components/feedback/FeedbackBoard';

const TITLE = 'Feedback & Suggestions · aturi.to';
const DESCRIPTION =
  'Report bugs, request features, and vote on what aturi.to builds next. Built on the userinput.app lexicons: every post lives in your own repo.';

export const metadata: Metadata = pageMetadata({ title: TITLE, description: DESCRIPTION });

export default function FeedbackPage() {
  return <FeedbackBoard />;
}
