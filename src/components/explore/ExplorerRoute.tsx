'use client';

import CollectionExplorer from './CollectionExplorer';
import RecordExplorer from './RecordExplorer';
import RepoExplorer from './RepoExplorer';

/**
 * What the three account routes render: /explore/{repo}, its collections
 * and their records. Their sidebar is the route group's layout
 * (AccountFrame), which stays mounted while this changes.
 */
export default function ExplorerRoute({
  repo,
  collection,
  rkey,
}: {
  repo: string;
  collection?: string;
  rkey?: string;
}) {
  if (collection && rkey) return <RecordExplorer repo={repo} collection={collection} rkey={rkey} />;
  if (collection) return <CollectionExplorer repo={repo} collection={collection} />;
  return <RepoExplorer repo={repo} />;
}
