'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Lock, Search } from 'lucide-react';
import { useAtprotoSession } from '@/components/AtprotoSessionProvider';
import type { IdentityBundle } from '@/utils/atproto/identity';
import { parseSpaceAtUri } from '@/utils/atproto/spaceUri';
import { encodeRepo, shortDid } from '@/utils/atproto/urls';
import { CHROME_RESULTS_ID, useChromeBarField } from '../ChromeBarContext';
import { formatCount } from '../collectionListHelpers';
import { FolderGlyph } from '../FileIcons';
import SignInPanel from '../SignInPanel';
import { SkeletonFolderGrid, SkeletonRowList } from '../skeletons/primitives';
import { useCollectionsDisplay } from '../useCollectionsDisplay';
import CreateSpaceButton from '../space/CreateSpaceButton';
import SpaceAccessPanel from '../space/SpaceAccessPanel';
import SpaceFolders, { SPACE_PARAM, SPACE_TYPE_PARAM } from '../space/SpaceFolders';
import SpaceGlance from '../space/SpaceGlance';
import { SpaceTreeList, useSpaceTree, type SpaceTree } from '../space/SpaceTree';
import { useOwnPdsTransport, useSpaceGrant, useSpaceManageOps } from '../space/useSpaceAccess';
import { CollectionsDisplaySwitch } from './CollectionFolders';

/**
 * Spaces listed on the tab. Every listed space costs a records scan at load
 * (useSpaceTree), so this caps what opening the tab spends.
 */
const SPACES_LIMIT = 50;

/**
 * The repo page's Spaces tab: the permissioned data this account has
 * written, beside its public collections and drawn the same two ways (List
 * or Files, src/lib/explorerView.ts).
 *
 * Only the account itself sees anything here, and that is a protocol limit
 * rather than a product choice: `listSpaces` reads the caller's own PDS and
 * takes no subject parameter, so no request exists that asks which spaces
 * somebody else writes to, even for a member of the same spaces. Everyone
 * else gets the tab with its contents locked, and the way to open it if they
 * are the account: a tab that vanished for them would say nothing about
 * what's there or how to see it.
 *
 * The spaces themselves, their members and their records keep their own
 * pages under /explore/{authority}/space/…, which this links into the way
 * the Collections tab links into a collection.
 */
export default function SpacesTab({ identity }: { identity: IdentityBundle }) {
  const files = useCollectionsDisplay() === 'files';
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { did: signedInDid, loading: sessionLoading } = useAtprotoSession();
  const grant = useSpaceGrant();
  const transport = useOwnPdsTransport();
  const manageOps = useSpaceManageOps();
  const [filter, setFilter] = useState('');

  const isSelf = Boolean(signedInDid && signedInDid === identity.did);
  // Any space grant carries listSpaces; the PDS treats it as a `read_self`
  // request, which a `read` grant also satisfies.
  const canList = isSelf && (grant === 'read' || grant === 'read_self');
  // A space is always anchored on the caller's own DID, so creating one
  // belongs on the account's own tab and nowhere else. Offered apart from
  // `canList`: the create grant carries `read_self`, so someone who granted
  // only management can still make a space and be taken to it.
  const canCreate = isSelf && transport !== null && Boolean(manageOps?.has('create'));
  const tree = useSpaceTree({ enabled: canList, limit: SPACES_LIMIT });

  const repoSeg = encodeRepo(identity.handle || identity.did);
  // The folders move by rewriting the address, so they need it spelled as
  // the address bar has it (a handle or a DID).
  const base = (pathname ?? `/explore/${repoSeg}`).split('/').slice(0, 3).join('/');
  const type = files ? searchParams.get(SPACE_TYPE_PARAM) : null;
  const space = files ? searchParams.get(SPACE_PARAM) : null;

  const query = filter.trim().toLowerCase();
  const listTree = useMemo(() => narrowTree(tree, query, signedInDid ?? ''), [tree, query, signedInDid]);
  const listed = tree.uris.length > 0;
  const narrowed = query !== '';

  // Mirrors the filter into the bottom chrome bar, which takes it over on
  // phones, as the Collections tab does. Only while there are spaces to
  // narrow; otherwise the bar keeps its jump search.
  useChromeBarField(
    canList && listed
      ? {
          placeholder: 'Filter spaces…',
          label: 'Filter this account’s spaces',
          value: filter,
          onChange: setFilter,
          resultsId: CHROME_RESULTS_ID,
          inPage: true,
          status: narrowed
            ? `${formatCount(listTree.uris.length)}/${formatCount(tree.uris.length)}`
            : formatCount(tree.uris.length),
        }
      : null,
  );

  let body: React.ReactNode;
  if (sessionLoading || (isSelf && grant === 'unknown')) {
    body = files ? <SkeletonFolderGrid tiles={4} /> : <SkeletonRowList rows={3} trailingWidth="5rem" />;
  } else if (!isSelf) {
    body = <PrivateSpaces identity={identity} files={files} signedInDid={signedInDid} />;
  } else if (!canList) {
    body = <SpaceAccessPanel state={{ status: 'no-grant' }} />;
  } else if (tree.error) {
    body = <p className="fx-sp-err">{tree.error}</p>;
  } else if (!listed && tree.loading) {
    body = files ? <SkeletonFolderGrid tiles={4} /> : <SkeletonRowList rows={3} trailingWidth="5rem" />;
  } else if (!listed) {
    body = (
      <p className="fx-empty">
        You haven’t written to any spaces yet. Apps built on spaces write
        there for you; <Link href="/explore/spaces">find one to try</Link>.
      </p>
    );
  } else if (files) {
    body = (
      <SpaceFolders
        identity={identity}
        base={base}
        tree={tree}
        memberDid={signedInDid ?? ''}
        filter={filter}
        type={type}
        space={space}
      />
    );
  } else {
    body = (
      <>
        {!narrowed && <SpaceGlance tree={tree} myDid={signedInDid ?? ''} />}
        {listTree.uris.length > 0 ? (
          <SpaceTreeList tree={listTree} memberDid={signedInDid ?? ''} />
        ) : (
          <p className="fx-empty">
            No spaces match <code>{filter.trim()}</code>.
          </p>
        )}
      </>
    );
  }

  return (
    <div
      id={CHROME_RESULTS_ID}
      className="fx-tree-pane fx-sp-tab"
      style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}
    >
      <div className="fx-tree-tools">
        {canList && listed && (
          <>
            <label className="fx-field">
              <Search size={14} aria-hidden />
              <span className="fx-sr">Filter spaces</span>
              <input
                type="text"
                placeholder={`Filter ${tree.uris.length} space${tree.uris.length === 1 ? '' : 's'}`}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              {narrowed && (
                <span className="fx-field-status">
                  {listTree.uris.length}/{tree.uris.length}
                </span>
              )}
            </label>
            {/* Phone only: the field above is hidden there (the bottom bar
                carries it), so the row says what it's listing instead. */}
            <span className="fx-tree-count" aria-hidden>
              {narrowed ? `${listTree.uris.length} of ${tree.uris.length}` : tree.uris.length} space
              {tree.uris.length === 1 ? '' : 's'}
            </span>
          </>
        )}
        {!(canList && listed) && (
          <span className="fx-sp-tab-label">
            <Lock size={13} aria-hidden />
            Permissioned data
          </span>
        )}
        <CollectionsDisplaySwitch ariaLabel="Show spaces as" />
        {canCreate && transport && (
          <CreateSpaceButton transport={transport} authority={identity.handle || identity.did} />
        )}
      </div>
      <div className="fx-sp-tab-body">
        {body}
        {canList && tree.more && (
          <p className="fx-sp-note">Showing the first {SPACES_LIMIT} spaces.</p>
        )}
      </div>
    </div>
  );
}

/**
 * The tree narrowed to the spaces a filter matches: by address (type, key,
 * authority DID), by the authority's handle, or by a collection written in
 * it. The list draws whatever `uris` holds, so narrowing that narrows the
 * list and leaves the fetched contents alone.
 */
function narrowTree(tree: SpaceTree, query: string, memberDid: string): SpaceTree {
  if (!query) return tree;
  const uris = tree.uris.filter((uri) => {
    const parts = parseSpaceAtUri(uri);
    const handle = parts ? tree.handles.get(parts.authority) : undefined;
    const contents = tree.contents.get(uri);
    const collections =
      contents?.status === 'ready' ? contents.collections.map((node) => node.collection).join('\n') : '';
    const own = parts?.authority === memberDid ? 'yours' : '';
    return `${uri}\n${handle ?? ''}\n${own}\n${collections}`.toLowerCase().includes(query);
  });
  return { ...tree, uris };
}

/**
 * The tab for anyone but the account: its spaces as one locked folder (or,
 * in the list, a lock), what that means, and the way in if this is your
 * account. Signed in as someone else, it also offers your own spaces.
 */
function PrivateSpaces({
  identity,
  files,
  signedInDid,
}: {
  identity: IdentityBundle;
  files: boolean;
  signedInDid: string | null | undefined;
}) {
  const name = identity.handle ? `@${identity.handle}` : shortDid(identity.did);
  return (
    <div className="fx-sp-locked">
      {files ? (
        <span className="fx-sp-locked-folder" aria-hidden>
          <FolderGlyph />
          <Lock size={20} strokeWidth={2.25} />
        </span>
      ) : (
        <span className="fx-sp-locked-icon" aria-hidden>
          <Lock size={18} />
        </span>
      )}
      <h3 className="fx-sp-locked-h">
        {signedInDid ? `Only ${name} can see their spaces` : `Sign in to view ${name}’s spaces`}
      </h3>
      <p className="fx-sp-locked-body">
        Spaces hold records outside the public repo, readable only by the
        people and apps a space lets in.{' '}
        {signedInDid
          ? 'The list of spaces an account writes to is readable by that account alone, even to members of the same spaces. If this is also your account, sign in as it.'
          : 'If this is your account, sign in to see the spaces you’ve written to.'}
      </p>
      <SignInPanel defaultInput={identity.handle || identity.did} />
      {signedInDid ? (
        <Link href={`/explore/${encodeRepo(signedInDid)}?tab=spaces`} prefetch={false} className="fx-sp-locked-link">
          View your own spaces →
        </Link>
      ) : (
        <p className="fx-sp-note">
          Reading spaces needs the permissioned-data permission, which the
          permission screen offers on servers that support spaces.
        </p>
      )}
    </div>
  );
}
