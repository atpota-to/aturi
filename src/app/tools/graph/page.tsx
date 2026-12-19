import { Suspense } from 'react';
import SocialGraph from '@/components/tools/SocialGraph';
import { ToolShell } from '@/components/tools/ToolFrame';
import { toolMetadata } from '@/lib/tools/metadata';

export const metadata = toolMetadata('graph');

/**
 * The tool reads its input from the query string, so it renders in the
 * browser under a Suspense boundary; the static HTML carries the head card.
 */
export default function SocialGraphPage() {
  return (
    <Suspense fallback={<ToolShell slug="graph" wide />}>
      <SocialGraph />
    </Suspense>
  );
}
