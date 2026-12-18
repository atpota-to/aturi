import { Suspense } from 'react';
import type { Metadata } from 'next';
import StreamMonitor, { StreamMonitorSkeleton } from '@/components/tools/StreamMonitor';
import { ChromeBarProvider } from '@/components/explore/ChromeBarContext';
import ExploreChromeBar from '@/components/explore/ExploreChromeBar';
import { TOOLS_OG_IMAGE } from '@/lib/tools/metadata';

const TITLE = 'Stream monitor · aturi.to';
const DESCRIPTION =
  'Watch atproto activity live: Jetstream commits, identity and account events, and PLC directory operations, filtered by event type, account, collection or text.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION, type: 'website', images: [TOOLS_OG_IMAGE] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: [TOOLS_OG_IMAGE] },
};

/** The intro, which the monitor keeps behind an ⓘ beside its title. */
const about = (
  <>
    <p>
      Live records from Jetstream and every <code>did:plc</code> operation from the PLC directory.
    </p>
    <p>Pause holds new events and stays connected. Stop disconnects. Filters are kept in the link.</p>
  </>
);

/**
 * The monitor reads its filters from the query string, so it renders in the
 * browser under a Suspense boundary; the static HTML carries the frame, the
 * title and the intro.
 *
 * The explorer's bottom bar comes along (ChromeBarProvider) for phones,
 * where it becomes the monitor's toolbar: Pause and Stop, the text filter
 * and the filters button. Wider, the monitor's own toolbar holds all of
 * that, so the bar is phone only.
 */
export default function StreamMonitorPage() {
  return (
    <ChromeBarProvider>
      <Suspense fallback={<StreamMonitorSkeleton about={about} />}>
        <StreamMonitor about={about} />
      </Suspense>
      <ExploreChromeBar phoneOnly />
    </ChromeBarProvider>
  );
}
