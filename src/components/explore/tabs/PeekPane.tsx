'use client';

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Link2 } from 'lucide-react';
import { resolveIdentifier, type IdentityBundle } from '@/utils/atproto/identity';
import {
  backlinkDetailsVersion,
  cachedProfile,
  loadProfiles,
  subscribeBacklinkDetails,
} from '@/utils/atproto/backlinkDetails';
import { encodeRepo, shortDid } from '@/utils/atproto/urls';
import type { PeekTarget } from '@/lib/explorerView';
import { RecordPane, type RecordPaneTab } from '../RecordExplorer';
import { RecordBodySkeleton } from '../skeletons/pages';

/**
 * A linking record, opened beside the list it was picked from. It is a
 * record like any other and shows as one (<RecordPane>), but it usually
 * lives in someone else's repository, so a bar over it says whose and
 * offers the way there. Opening it properly is how to go on from it: its
 * own backlinks card lists what links to *it*.
 */
export function PeekPane({
  peek,
  own,
  controls,
  tab,
  onTab,
  onClose,
}: {
  peek: PeekTarget;
  /** The page's account: a record that links from this same repository. */
  own: IdentityBundle | null;
  /** Stepping and closing, drawn in the pane's head. */
  controls: ReactNode;
  tab: RecordPaneTab;
  onTab: (tab: RecordPaneTab) => void;
  onClose: () => void;
}) {
  const local = own !== null && peek.did === own.did;
  const [resolved, setResolved] = useState<{ identity: IdentityBundle | null; failed: boolean } | null>(
    null,
  );
  useEffect(() => {
    if (local) return;
    let cancelled = false;
    resolveIdentifier(peek.did)
      .then((identity) => {
        if (!cancelled) setResolved({ identity, failed: false });
      })
      .catch(() => {
        if (!cancelled) setResolved({ identity: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [peek.did, local]);
  const identity = local ? own : (resolved?.identity ?? null);

  // The list this record was picked from has usually fetched its author
  // already; a peek opened from a link has not.
  useSyncExternalStore(subscribeBacklinkDetails, backlinkDetailsVersion, () => 0);
  useEffect(() => {
    void loadProfiles([peek.did]);
  }, [peek.did]);
  const profile = cachedProfile(peek.did);
  const handle = profile?.handle || identity?.handle || null;
  const name = profile?.displayName?.trim() || (handle ? `@${handle}` : shortDid(peek.did));
  const repoSeg = encodeRepo(handle || peek.did);
  const recordHref = `/explore/${repoSeg}/${peek.collection}/${encodeURIComponent(peek.rkey)}`;

  return (
    <div className="fx-wb-peek">
      <div className="fx-wb-peek-bar">
        <span className="fx-wb-peek-what">
          <Link2 size={13} aria-hidden />
          Links here, from
        </span>
        <Link
          href={`/explore/${repoSeg}`}
          prefetch={false}
          rel="nofollow"
          className="fx-wb-peek-who"
          title={handle ? `@${handle}` : peek.did}
        >
          {profile?.avatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={profile.avatar.replace('/img/avatar/', '/img/avatar_thumbnail/')}
              alt=""
              width={18}
              height={18}
            />
          ) : null}
          <span>{name}</span>
        </Link>
        <Link
          href={recordHref}
          prefetch={false}
          rel="nofollow"
          className="fx-btn fx-btn-sm fx-wb-peek-open"
          title="Open this record in its own repository"
        >
          Open
          <ArrowUpRight size={13} aria-hidden />
        </Link>
      </div>
      {identity ? (
        <RecordPane
          identity={identity}
          collection={peek.collection}
          rkey={peek.rkey}
          controls={controls}
          tab={tab}
          onTab={onTab}
          onDeleted={onClose}
          // Backlinks listed in the pane, as the record page's own aside
          // lists them. The pane used to link each relationship to
          // `?links=` on the record page, an address only the removed
          // Workbench read, so those links opened the record with nothing
          // selected.
          links={null}
        />
      ) : (
        // The pane's own frame, so the key and the way out are there while
        // the account resolves, and if it never does.
        <div className="fn-rec fx-wb-rec">
          <div className="fx-wb-insp-head">
            <h2 className="fx-wb-insp-rkey" title={peek.rkey}>
              {peek.rkey}
            </h2>
            <div className="fx-wb-insp-ctl">{controls}</div>
          </div>
          <div className="fx-wb-insp-body">
            {resolved?.failed ? (
              <p className="explore-error" style={{ margin: 0 }}>
                Couldn’t resolve the account this record is in ({shortDid(peek.did)}).
              </p>
            ) : (
              <RecordBodySkeleton />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
