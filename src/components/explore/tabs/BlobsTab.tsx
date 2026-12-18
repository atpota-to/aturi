'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { ChevronRight, ExternalLink, Search, Server } from 'lucide-react';
import { Segmented } from '@/components/explore/lexicons/primitives';
import { mediaKindOf, type BlobRef, type MediaKind } from '@/lib/repoStats';
import { formatBytes } from '@/lib/tools/carFormat';
import type { IdentityBundle } from '@/utils/atproto/identity';
import { pdsHostname } from '@/utils/atproto/pdsServer';
import { getRepoUrl } from '@/utils/atproto/pdsClient';
import { formatTidRelative } from '@/utils/atproto/tid';
import { encodeRepo } from '@/utils/atproto/urls';
import { getBlobUrl } from '@/utils/recordImages';
import { CHROME_RESULTS_ID, useChromeBarField } from '../ChromeBarContext';
import { formatCount } from '../collectionListHelpers';
import { FileGlyph, FolderGlyph } from '../FileIcons';
import ExportStatus from '../stats/ExportStatus';
import { useRepoExport } from '../stats/repoExport';
import { useCollectionsDisplay } from '../useCollectionsDisplay';
import { CollectionsDisplaySwitch, openFolderInPlace } from './CollectionFolders';

/**
 * The repo page's Blobs tab: the images, video and other files this
 * account's records point to, kept on its PDS beside the repository and
 * drawn the two ways the explorer draws everything (List or Files).
 *
 * The PDS can list a repository's blobs (com.atproto.sync.listBlobs), but
 * only as bare CIDs: not what kind of file each is, how large, or which
 * record uses it. The records say all three, so the list comes from them,
 * out of the same export the Stats tab reads (stats/repoExport.ts, indexed
 * by lib/repoStats.ts): opening either tab downloads it once for both. A
 * blob two records share is one entry, under the earliest of them.
 *
 * In Files, the kinds are folders (`?btype=`, rewritten in place as the
 * Collections tab's folders are) and an image's tile is the image itself,
 * fetched from the PDS only as it scrolls into view: a folder of thousands
 * of photos costs what is on screen, not the whole folder. Either view opens
 * a blob's record, where it is shown with what it belongs to; the list also
 * links to the file itself.
 */

/** The open kind folder on the Blobs tab, beside `tab=blobs`. */
export const BLOB_KIND_PARAM = 'btype';

const KINDS: MediaKind[] = ['image', 'video', 'audio', 'other'];
const KIND_FOLDER: Record<MediaKind, string> = {
  image: 'images',
  video: 'videos',
  audio: 'audio',
  other: 'other files',
};

/** Tiles and rows drawn at first, and added each time "Show more" is pressed. */
const TILES_PAGE = 60;
const ROWS_PAGE = 100;

type Sort = 'newest' | 'largest';

const fullDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function blobsHref(base: string, kind?: MediaKind): string {
  const params = new URLSearchParams({ tab: 'blobs' });
  if (kind) params.set(BLOB_KIND_PARAM, kind);
  return `${base}?${params.toString()}`;
}

/** What a file's icon is labelled with: `image/jpeg` → `jpeg`. */
function extensionOf(mimeType: string): string {
  const sub = (mimeType.split('/')[1] ?? '').split(/[+;]/)[0];
  if (!sub || sub === 'octet-stream') return 'bin';
  const at = sub.lastIndexOf('.');
  return at >= 0 ? sub.slice(at + 1) : sub;
}

function shortCid(cid: string): string {
  return cid.length > 16 ? `${cid.slice(0, 8)}…${cid.slice(-6)}` : cid;
}

function matches(blob: BlobRef, query: string): boolean {
  if (!query) return true;
  return `${blob.cid}\n${blob.mimeType}\n${blob.collection}/${blob.rkey}\n${blob.alt ?? ''}`
    .toLowerCase()
    .includes(query);
}

export default function BlobsTab({ identity }: { identity: IdentityBundle }) {
  const files = useCollectionsDisplay() === 'files';
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const inactive = identity.repoStatus !== null;
  const { state, stop, restart } = useRepoExport(identity.did, identity.pds, !inactive);
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<Sort>('newest');

  const repoSeg = encodeRepo(identity.handle || identity.did);
  const base = (pathname ?? `/explore/${repoSeg}`).split('/').slice(0, 3).join('/');
  const kindParam = files ? searchParams.get(BLOB_KIND_PARAM) : null;
  const kind = KINDS.find((k) => k === kindParam) ?? null;

  const all = state.status === 'ready' ? state.index.blobs : null;
  const query = filter.trim().toLowerCase();
  const sorted = useMemo(
    () => (all && sort === 'largest' ? [...all].sort((a, b) => b.size - a.size) : all ?? []),
    [all, sort],
  );
  const shown = useMemo(() => sorted.filter((blob) => matches(blob, query)), [sorted, query]);
  const totalBytes = useMemo(() => (all ?? []).reduce((sum, blob) => sum + blob.size, 0), [all]);
  const narrowed = query !== '';

  // The bottom chrome bar carries the filter on phones, as on the other tabs.
  useChromeBarField(
    all && all.length > 0
      ? {
          placeholder: 'Filter blobs…',
          label: 'Filter this account’s blobs',
          value: filter,
          onChange: setFilter,
          resultsId: CHROME_RESULTS_ID,
          inPage: true,
          status: narrowed ? `${formatCount(shown.length)}/${formatCount(all.length)}` : formatCount(all.length),
        }
      : null,
  );

  let body: React.ReactNode;
  if (inactive) {
    body = (
      <p className="fx-empty">
        This repo is {identity.repoStatus?.status ?? 'inactive'}, so its PDS won&rsquo;t send the export its blobs
        are listed from.
      </p>
    );
  } else if (state.status !== 'ready') {
    body = (
      <div className="fx-bl-status">
        <p className="fx-bl-intro">
          Blobs are the images, video and other files records point to. They&rsquo;re listed from the records
          themselves, read from the repo&rsquo;s full export in this browser.
        </p>
        <ExportStatus
          state={state}
          href={getRepoUrl(identity.pds, identity.did)}
          tooLarge="its blobs can’t be listed here"
          onStop={stop}
          onRestart={restart}
        />
      </div>
    );
  } else if (sorted.length === 0) {
    body = <p className="fx-empty">No record in this repo points to a blob.</p>;
  } else if (files) {
    body = (
      <BlobFolders
        key={`${kind}|${sort}|${query}`}
        identity={identity}
        base={base}
        repoSeg={repoSeg}
        blobs={shown}
        all={sorted}
        kind={kind}
        filter={filter}
      />
    );
  } else {
    body = <BlobList key={`${sort}|${query}`} identity={identity} repoSeg={repoSeg} blobs={shown} filter={filter} />;
  }

  return (
    <div id={CHROME_RESULTS_ID} className="fx-tree-pane fx-bl-tab">
      <div className="fx-tree-tools">
        {all && all.length > 0 && (
          <>
            <label className="fx-field">
              <Search size={14} aria-hidden />
              <span className="fx-sr">Filter blobs</span>
              <input
                type="text"
                placeholder={`Filter ${formatCount(all.length)} blob${all.length === 1 ? '' : 's'}`}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              {narrowed && (
                <span className="fx-field-status">
                  {formatCount(shown.length)}/{formatCount(all.length)}
                </span>
              )}
            </label>
            <span className="fx-bl-total">{formatBytes(totalBytes)}</span>
            {/* Phone only: the field above is hidden there (the bottom bar
                carries it), so the row says what it's listing instead. */}
            <span className="fx-tree-count" aria-hidden>
              {narrowed ? `${formatCount(shown.length)} of ${formatCount(all.length)}` : formatCount(all.length)} blob
              {all.length === 1 ? '' : 's'}
            </span>
            <span className="fx-bl-sort">
              <Segmented
                ariaLabel="Order blobs by"
                options={[
                  { value: 'newest', label: 'Newest' },
                  { value: 'largest', label: 'Largest' },
                ]}
                value={sort}
                onChange={setSort}
              />
            </span>
          </>
        )}
        <CollectionsDisplaySwitch ariaLabel="Show blobs as" />
      </div>
      <div className="fx-bl-body">{body}</div>
    </div>
  );
}

/* -------------------------------------------------------------------------- *
 * Files
 * -------------------------------------------------------------------------- */

function BlobFolders({
  identity,
  base,
  repoSeg,
  blobs,
  all,
  kind,
  filter,
}: {
  identity: IdentityBundle;
  base: string;
  repoSeg: string;
  /** The blobs the filter leaves, in order. */
  blobs: BlobRef[];
  /** Every blob, for the folders' counts. */
  all: BlobRef[];
  kind: MediaKind | null;
  filter: string;
}) {
  const [limit, setLimit] = useState(TILES_PAGE);
  const query = filter.trim();

  const folders = useMemo(() => {
    const counts = new Map<MediaKind, { files: number; bytes: number }>();
    for (const blob of all) {
      const k = mediaKindOf(blob.mimeType);
      const entry = counts.get(k) ?? { files: 0, bytes: 0 };
      entry.files++;
      entry.bytes += blob.size;
      counts.set(k, entry);
    }
    return KINDS.filter((k) => counts.has(k)).map((k) => ({ kind: k, ...counts.get(k)! }));
  }, [all]);

  // At the top with nothing typed, the kinds as folders; inside one, or
  // filtering from the top, the blobs themselves.
  const tiles = kind ? blobs.filter((blob) => mediaKindOf(blob.mimeType) === kind) : query ? blobs : null;

  return (
    <div className="fx-folders" onClickCapture={openFolderInPlace}>
      {kind && <BlobPath identity={identity} base={base} kind={kind} />}
      {tiles === null ? (
        <ul className="fx-fd-grid">
          {folders.map((folder) => (
            <li key={folder.kind} className="fx-fd-item">
              <Link
                href={blobsHref(base, folder.kind)}
                prefetch={false}
                rel="nofollow"
                className="fx-fd-tile"
                title={`${KIND_FOLDER[folder.kind]}: ${formatCount(folder.files)} files, ${formatBytes(folder.bytes)}`}
              >
                <FolderGlyph />
                <code className="fx-fd-name">{KIND_FOLDER[folder.kind]}</code>
                <span className="fx-fd-meta">
                  {formatCount(folder.files)} file{folder.files === 1 ? '' : 's'} · {formatBytes(folder.bytes)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : tiles.length === 0 ? (
        <p className="fx-empty">
          {query ? (
            <>
              Nothing here matches <code>{query}</code>.
            </>
          ) : (
            <>No {KIND_FOLDER[kind ?? 'other']} here.</>
          )}
        </p>
      ) : (
        <>
          <ul className="fx-fd-grid">
            {tiles.slice(0, limit).map((blob) => (
              <BlobTile key={blob.cid} blob={blob} identity={identity} repoSeg={repoSeg} />
            ))}
          </ul>
          {tiles.length > limit && (
            <button type="button" className="fx-btn fx-btn-sm fx-bl-more" onClick={() => setLimit(limit + TILES_PAGE)}>
              Show more ({formatCount(tiles.length - limit)} left)
            </button>
          )}
        </>
      )}
    </div>
  );
}

function recordHref(repoSeg: string, blob: BlobRef): string {
  return `/explore/${repoSeg}/${blob.collection}/${encodeURIComponent(blob.rkey)}`;
}

function BlobTile({ blob, identity, repoSeg }: { blob: BlobRef; identity: IdentityBundle; repoSeg: string }) {
  const when = Number.isNaN(blob.ms) ? null : new Date(blob.ms);
  return (
    <li className="fx-fd-item">
      <Link
        href={recordHref(repoSeg, blob)}
        prefetch={false}
        rel="nofollow"
        className="fx-fd-tile fx-bl-tile"
        title={`${blob.alt ? `${blob.alt}\n` : ''}${blob.mimeType}, ${formatBytes(blob.size)}\nIn ${blob.collection}/${blob.rkey}`}
      >
        <BlobThumb blob={blob} identity={identity} />
        <code className="fx-fd-name">{shortCid(blob.cid)}</code>
        <span className="fx-fd-meta">
          {formatBytes(blob.size)}
          {when ? ` · ${formatTidRelative(when)}` : ''}
        </span>
      </Link>
    </li>
  );
}

/**
 * An image blob as itself, read from the PDS as it scrolls into view; any
 * other blob, or an image that won't draw (a format the browser can't
 * show, a blob the PDS no longer has), as a file wearing its extension.
 */
function BlobThumb({ blob, identity, small }: { blob: BlobRef; identity: IdentityBundle; small?: boolean }) {
  const [failed, setFailed] = useState(false);
  if (mediaKindOf(blob.mimeType) !== 'image' || failed) {
    return <FileGlyph kind={extensionOf(blob.mimeType)} />;
  }
  return (
    <span className="fx-bl-thumb" data-small={small || undefined}>
      {/* Plain <img>: a PDS isn't one of next.config's image hosts, and a
          thumbnail of a blob is the blob. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={getBlobUrl(identity.pds, identity.did, blob.cid)}
        alt={blob.alt ?? ''}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    </span>
  );
}

/** Where you are among the blobs: the PDS, the account, its blobs, the open kind. */
function BlobPath({ identity, base, kind }: { identity: IdentityBundle; base: string; kind: MediaKind }) {
  const pdsHost = pdsHostname(identity.pds);
  const sep = <ChevronRight size={12} aria-hidden className="fx-fd-path-sep" />;
  return (
    <nav aria-label="Path" className="fx-fd-path">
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
      <Link href={blobsHref(base)} prefetch={false} rel="nofollow" className="fx-fd-crumb">
        <FolderGlyph />
        blobs
      </Link>
      {sep}
      <Link href={blobsHref(base, kind)} prefetch={false} rel="nofollow" className="fx-fd-crumb" aria-current="page">
        <FolderGlyph />
        {KIND_FOLDER[kind]}
      </Link>
    </nav>
  );
}

/* -------------------------------------------------------------------------- *
 * List
 * -------------------------------------------------------------------------- */

function BlobList({
  identity,
  repoSeg,
  blobs,
  filter,
}: {
  identity: IdentityBundle;
  repoSeg: string;
  blobs: BlobRef[];
  filter: string;
}) {
  const [limit, setLimit] = useState(ROWS_PAGE);
  if (blobs.length === 0) {
    return (
      <p className="fx-empty">
        No blobs match <code>{filter.trim()}</code>.
      </p>
    );
  }
  return (
    <>
      <ul className="fx-bl-list">
        <li className="fx-bl-head" aria-hidden>
          <span />
          <span>Blob</span>
          <span>Size</span>
          <span>Used in</span>
          <span>Created</span>
          <span />
        </li>
        {blobs.slice(0, limit).map((blob) => {
          const when = Number.isNaN(blob.ms) ? null : new Date(blob.ms);
          return (
            <li key={blob.cid} className="fx-bl-item">
              <Link
                href={recordHref(repoSeg, blob)}
                prefetch={false}
                rel="nofollow"
                className="fx-bl-row"
                title={blob.alt ?? undefined}
              >
                <span className="fx-bl-pic">
                  <BlobThumb blob={blob} identity={identity} small />
                </span>
                <span className="fx-bl-id">
                  <code>{shortCid(blob.cid)}</code>
                  <span>{blob.mimeType}</span>
                </span>
                <span className="fx-bl-size">{formatBytes(blob.size)}</span>
                <span className="fx-bl-used">
                  <code>{blob.collection}</code>
                  {blob.refs > 1 && <span> and {blob.refs - 1} more</span>}
                </span>
                <span className="fx-bl-when">
                  {when && (
                    <time dateTime={when.toISOString()} title={when.toISOString()}>
                      {fullDay.format(when)}
                    </time>
                  )}
                </span>
              </Link>
              <a
                href={getBlobUrl(identity.pds, identity.did, blob.cid)}
                target="_blank"
                rel="noreferrer noopener"
                className="fx-bl-open"
                aria-label={`Open blob ${blob.cid}`}
                title="Open the file itself"
              >
                <ExternalLink size={14} aria-hidden />
              </a>
            </li>
          );
        })}
      </ul>
      {blobs.length > limit && (
        <button type="button" className="fx-btn fx-btn-sm fx-bl-more" onClick={() => setLimit(limit + ROWS_PAGE)}>
          Show more ({formatCount(blobs.length - limit)} left)
        </button>
      )}
    </>
  );
}
