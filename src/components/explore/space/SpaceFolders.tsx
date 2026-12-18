'use client';

import { useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import { ChevronRight, Info, Lock, Server } from 'lucide-react';
import type { IdentityBundle } from '@/utils/atproto/identity';
import { pdsHostname } from '@/utils/atproto/pdsServer';
import { parseSpaceAtUri, type SpaceAtUriParts } from '@/utils/atproto/spaceUri';
import { encodeRepo, shortDid, spaceExplorePath } from '@/utils/atproto/urls';
import { Nsid } from '../lexicons/primitives';
import { FolderGlyph } from '../FileIcons';
import { formatCount } from '../collectionListHelpers';
import { SkeletonFolderGrid } from '../skeletons/primitives';
import { namespaceOf, openFolderInPlace } from '../tabs/CollectionFolders';
import type { SpaceTree } from './SpaceTree';

/**
 * The open folder on the Spaces tab, as `?stype=` (a space type) or
 * `?space=` (one space, by its `at:space/` ref). Beside `tab=spaces`, like
 * the Collections tab's `?ns=`: moving between them rewrites the address in
 * place (openFolderInPlace), so Back steps out of a folder.
 */
export const SPACE_TYPE_PARAM = 'stype';
export const SPACE_PARAM = 'space';

/** The Spaces tab, with a folder open or at its top. */
export function spacesHref(base: string, folder?: { type?: string; space?: string }): string {
  const params = new URLSearchParams({ tab: 'spaces' });
  if (folder?.space) params.set(SPACE_PARAM, folder.space);
  else if (folder?.type) params.set(SPACE_TYPE_PARAM, folder.type);
  return `${base}?${params.toString()}`;
}

type Folder = {
  key: string;
  name: string;
  /** A second line under the name, for what tells two folders apart. */
  caption?: string;
  title: string;
  href: string;
  detail: string;
  /** A namespace's prefix, for its app's mark on the folder. */
  prefix?: string;
};

/**
 * Who runs a space, as the folder names it: "yours" for the visitor's own,
 * otherwise the authority's handle, or its DID until (or unless) that
 * resolves. The same labels as the list's rows (SpaceTree).
 */
function authorityLabel(parts: SpaceAtUriParts, tree: SpaceTree, memberDid: string): string {
  if (parts.authority === memberDid) return 'yours';
  const handle = tree.handles.get(parts.authority);
  return handle ? `@${handle}` : shortDid(parts.authority);
}

/** Records the scan counted in one space, as the folder's second line. */
function recordsDetail(tree: SpaceTree, uri: string): string {
  const entry = tree.contents.get(uri);
  if (!entry || entry.status === 'loading') return 'Loading…';
  if (entry.status === 'error') return 'Couldn’t read';
  const count = entry.collections.reduce((sum, node) => sum + node.count, 0);
  return `${formatCount(count)}${entry.complete ? '' : '+'} record${count === 1 ? '' : 's'}`;
}

/**
 * The Spaces tab as a file browser, the permissioned twin of
 * CollectionFolders: the space types an account writes to as folders, each
 * type's spaces as folders inside it, and a space's collections as folders
 * inside that, each opening on its own page with its records as files. The
 * same three levels the list draws (SpaceTreeList: a type heading, its
 * spaces, their collections), so switching between the two keeps the shape.
 *
 * Everything here is what the tree has already fetched (useSpaceTree); the
 * folders add no requests of their own.
 *
 * The tab's filter narrows what's shown. At the top it looks through every
 * space rather than the type names, so typing a key or an authority's
 * handle finds the space wherever it is.
 */
export default function SpaceFolders({
  identity,
  base,
  tree,
  memberDid,
  filter,
  type,
  space,
}: {
  identity: IdentityBundle;
  /** "/explore/{repo}", spelled as the address bar has it. */
  base: string;
  tree: SpaceTree;
  /** The signed-in account, whose records in each space these are. */
  memberDid: string;
  filter: string;
  /** The open type folder (`?stype=`). */
  type: string | null;
  /** The open space folder (`?space=`). */
  space: string | null;
}) {
  const query = filter.trim().toLowerCase();

  const types = useMemo(() => {
    const buckets = new Map<string, string[]>();
    for (const uri of tree.uris) {
      const parts = parseSpaceAtUri(uri);
      if (!parts) continue;
      const list = buckets.get(parts.spaceType);
      if (list) list.push(uri);
      else buckets.set(parts.spaceType, [uri]);
    }
    return Array.from(buckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, uris]) => ({ type: name, uris }));
  }, [tree.uris]);

  // A space is opened by its ref; the type folder above it is read off the
  // ref, so the path bar has it without a second parameter.
  const openSpace = space && tree.uris.includes(space) ? space : null;
  const openParts = openSpace ? parseSpaceAtUri(openSpace) : null;
  const openType = openParts?.spaceType ?? type;
  const openTypeEntry = openType ? types.find((t) => t.type === openType) ?? null : null;

  const folders = useMemo<Folder[]>(() => {
    const spaceFolder = (uri: string, withType: boolean): Folder | null => {
      const parts = parseSpaceAtUri(uri);
      if (!parts) return null;
      const who = authorityLabel(parts, tree, memberDid);
      return {
        key: uri,
        name: who,
        caption: withType ? `${parts.spaceType} · ${parts.skey}` : parts.skey,
        title: uri,
        href: spacesHref(base, { space: uri }),
        detail: recordsDetail(tree, uri),
        prefix: namespaceOf(parts.spaceType),
      };
    };
    const spaceMatches = (uri: string) => {
      if (!query) return true;
      const parts = parseSpaceAtUri(uri);
      const who = parts ? authorityLabel(parts, tree, memberDid) : '';
      return `${uri}\n${who}`.toLowerCase().includes(query);
    };

    if (openParts && openSpace) {
      const entry = tree.contents.get(openSpace);
      if (entry?.status !== 'ready') return [];
      const memberPath = `${spaceExplorePath(openParts)}/${encodeRepo(memberDid)}`;
      return entry.collections
        .filter((node) => !query || node.collection.toLowerCase().includes(query))
        .map((node) => ({
          key: node.collection,
          name: node.collection,
          title: node.collection,
          href: `${memberPath}/${node.collection}`,
          detail: `${formatCount(node.count)}${entry.complete ? '' : '+'} record${node.count === 1 ? '' : 's'}`,
          prefix: namespaceOf(node.collection),
        }));
    }
    if (openTypeEntry) {
      return openTypeEntry.uris
        .filter(spaceMatches)
        .map((uri) => spaceFolder(uri, false))
        .filter((f): f is Folder => f !== null);
    }
    if (query) {
      return tree.uris
        .filter(spaceMatches)
        .map((uri) => spaceFolder(uri, true))
        .filter((f): f is Folder => f !== null);
    }
    return types.map(({ type: name, uris }) => ({
      key: name,
      name,
      title: name,
      href: spacesHref(base, { type: name }),
      detail: `${formatCount(uris.length)} space${uris.length === 1 ? '' : 's'}`,
      prefix: namespaceOf(name),
    }));
  }, [openParts, openSpace, openTypeEntry, query, tree, memberDid, base, types]);

  // Spaces whose address this app can't parse still get a tile at the top,
  // as text: each is a real space that simply has no page here, and hiding
  // it would be worse than showing it.
  const unparsed = !type && !space && !query ? tree.uris.filter((uri) => !parseSpaceAtUri(uri)) : [];

  const openEntry = openSpace ? tree.contents.get(openSpace) : undefined;
  const lost = (space && !openSpace) || (type && !space && !openTypeEntry);

  return (
    <div className="fx-folders" onClickCapture={openFolderInPlace}>
      {(type || space) && (
        <PathBar
          identity={identity}
          base={base}
          type={openType}
          space={openParts && openSpace ? { uri: openSpace, parts: openParts, label: authorityLabel(openParts, tree, memberDid) } : null}
        />
      )}
      {lost ? (
        <p className="fx-empty">
          {space ? (
            <>You haven’t written to that space, or it isn’t among the first {formatCount(tree.uris.length)} listed.</>
          ) : (
            <>
              No spaces of type <code>{type}</code> here.
            </>
          )}
        </p>
      ) : openSpace && (!openEntry || openEntry.status === 'loading') ? (
        <SkeletonFolderGrid tiles={4} />
      ) : openEntry?.status === 'error' ? (
        <p className="fx-sp-err">{openEntry.message}</p>
      ) : openEntry?.status === 'ready' && openEntry.collections.length === 0 ? (
        <p className="fx-empty">You haven’t written anything to this space yet.</p>
      ) : folders.length === 0 && unparsed.length === 0 ? (
        <p className="fx-empty">
          Nothing here matches <code>{filter.trim()}</code>.
        </p>
      ) : (
        <ul className="fx-fd-grid">
          {folders.map((folder) => (
            <li key={folder.key} className="fx-fd-item">
              <Link
                href={folder.href}
                prefetch={false}
                rel="nofollow"
                className="fx-fd-tile"
                title={folder.title}
              >
                <FolderGlyph prefix={folder.prefix} />
                <code className="fx-fd-name">
                  <Nsid value={folder.name} />
                </code>
                {folder.caption && <span className="fx-fd-cap">{folder.caption}</span>}
                <span className="fx-fd-meta">{folder.detail}</span>
              </Link>
            </li>
          ))}
          {unparsed.map((uri) => (
            <li key={uri} className="fx-fd-item">
              <span className="fx-fd-tile" data-skeleton title={uri}>
                <FolderGlyph />
                <code className="fx-fd-name">{uri}</code>
                <span className="fx-fd-meta">unrecognised address</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {openEntry?.status === 'ready' && !openEntry.complete && openEntry.collections.length > 0 && (
        <p className="fx-sp-note">
          Counts are lower bounds from the first records scanned. Open a
          collection for its full listing.
        </p>
      )}
    </div>
  );
}

/**
 * Where you are among the spaces, as a file browser's path bar: the PDS,
 * the account, its spaces, then the open type and space, each a way back
 * to it. With a space open, its own page (the authority, members and type)
 * is at the bar's far end, as the list's rows carry it on their info button.
 */
function PathBar({
  identity,
  base,
  type,
  space,
}: {
  identity: IdentityBundle;
  base: string;
  type: string | null;
  space: { uri: string; parts: SpaceAtUriParts; label: string } | null;
}) {
  const pdsHost = pdsHostname(identity.pds);
  const sep = <ChevronRight size={12} aria-hidden className="fx-fd-path-sep" />;

  // One line that scrolls sideways when the path outgrows it; keep the end,
  // where you are, in view.
  const barRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const bar = barRef.current;
    if (bar) bar.scrollLeft = bar.scrollWidth;
  }, [type, space?.uri]);

  return (
    <nav ref={barRef} aria-label="Path" className="fx-fd-path">
      <Link href={`/explore/pds/${encodeURIComponent(pdsHost)}`} prefetch={false} className="fx-fd-crumb">
        <Server size={12} aria-hidden />
        {pdsHost}
      </Link>
      {sep}
      <Link href={base} prefetch={false} className="fx-fd-crumb">
        <FolderGlyph />
        {identity.handle ? `@${identity.handle}` : identity.did}
      </Link>
      {sep}
      <Link href={spacesHref(base)} prefetch={false} rel="nofollow" className="fx-fd-crumb">
        <Lock size={12} aria-hidden />
        spaces
      </Link>
      {type && (
        <>
          {sep}
          <Link
            href={spacesHref(base, { type })}
            prefetch={false}
            rel="nofollow"
            className="fx-fd-crumb"
            aria-current={space ? undefined : 'page'}
          >
            <FolderGlyph prefix={namespaceOf(type)} />
            {type}
          </Link>
        </>
      )}
      {space && (
        <>
          {sep}
          <Link
            href={spacesHref(base, { space: space.uri })}
            prefetch={false}
            rel="nofollow"
            className="fx-fd-crumb"
            aria-current="page"
          >
            <FolderGlyph />
            {space.label} · {space.parts.skey}
          </Link>
          <Link
            href={spaceExplorePath(space.parts)}
            prefetch={false}
            className="fx-fd-crumb fx-fd-path-end"
            title="About this space"
          >
            <Info size={12} aria-hidden />
            About
          </Link>
        </>
      )}
    </nav>
  );
}
