import { Suspense } from 'react';
import VideoDownloader from '@/components/tools/VideoDownloader';
import { ToolShell } from '@/components/tools/ToolFrame';
import { toolMetadata } from '@/lib/tools/metadata';

export const metadata = toolMetadata('video');

/**
 * The tool reads its input from the query string, so it renders in the
 * browser under a Suspense boundary; the static HTML carries the head card.
 */
export default function VideoDownloaderPage() {
  return (
    <Suspense fallback={<ToolShell slug="video" />}>
      <VideoDownloader />
    </Suspense>
  );
}
