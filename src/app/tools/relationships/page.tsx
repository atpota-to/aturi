import { Suspense } from 'react';
import Relationships from '@/components/tools/Relationships';
import { ToolShell } from '@/components/tools/ToolFrame';
import { toolMetadata } from '@/lib/tools/metadata';

export const metadata = toolMetadata('relationships');

/**
 * The tool reads its input from the query string, so it renders in the
 * browser under a Suspense boundary; the static HTML carries the head card.
 */
export default function RelationshipsPage() {
  return (
    <Suspense fallback={<ToolShell slug="relationships" wide />}>
      <Relationships />
    </Suspense>
  );
}
