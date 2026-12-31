'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { AudioLines, ChevronRight, ExternalLink, Play, Search, Server } from 'lucide-react';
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
 * Collections tab's folders are) and each blob is a picture of itself
 * (BlobThumb), fetched only as it scrolls into view: a folder of thousands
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

const DAY = 86_400_000;
const fullDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const monthDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const monthYear = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' });

/**
 * A tile's date, short enough to share a line with the size under a tile a
 * third of a phone wide: how long ago for the last fortnight, as the
 * records' tiles say it, then the day, then (another year) the month.
 */
function tileDate(when: Date): string {
  const now = new Date();
  const age = now.getTime() - when.getTime();
  if (age >= 0 && age < 14 * DAY) return formatTidRelative(when);
  return when.getFullYear() === now.getFullYear() ? monthDay.format(when) : monthYear.format(when);
}

function blobsHref(base: string, kind?: MediaKind): string {
  const params = new URLSearchParams({ tab: 'blobs' });
  if (kind) params.set(BLOB_KIND_PARAM, kind);
  return `${base}?${params.toString()}`;
}

/** Types whose subtype isn't the extension people know them by. */
const EXTENSIONS: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'video/quicktime': 'mov',
};

/** What a file's icon is labelled with: `image/jpeg` → `jpeg`, `audio/mpeg` → `mp3`. */
function extensionOf(mimeType: string): string {
  const known = EXTENSIONS[mimeType.toLowerCase()];
  if (known) return known;
  const sub = (mimeType.split('/')[1] ?? '').split(/[+;]/)[0].replace(/^x-/, '');
  if (!sub || sub === 'octet-stream') return 'bin';
  const at = sub.lastIndexOf('.');
  return at >= 0 ? sub.slice(at + 1) : sub;
}

/**
 * A CID cut short in the middle: its first `lead` characters and its last
 * six. Blob CIDs all begin alike (`bafkrei…`), so the end is what tells
 * them apart and always shows; if even this won't fit, the start gives way.
 */
function Cid({ cid, lead }: { cid: string; lead: number }) {
  const cut = cid.length > lead + 8;
  return (
    <span className="fx-blob-cid" title={cut ? cid : undefined}>
      <span>{cut ? `${cid.slice(0, lead)}…` : cid}</span>
      {cut && <span>{cid.slice(-6)}</span>}
    </span>
  );
}

/**
 * The still Bluesky's video service keeps of a video posted there. The PDS
 * has no picture of a video to give: getBlob sends the whole file, and takes
 * no byte range to read only its start (nor can Safari play from a server
 * that won't). A video in any other record has no still, and is drawn.
 */
function videoStillUrl(did: string, blob: BlobRef): string | null {
  if (blob.collection !== 'app.bsky.feed.post') return null;
  return `https://video.bsky.app/watch/${encodeURIComponent(did)}/${blob.cid}/thumbnail.jpg`;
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
      <div className="fx-blob-status">
        <p className="fx-blob-intro">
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
    <div id={CHROME_RESULTS_ID} className="fx-tree-pane fx-blob-tab">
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
            <span className="fx-blob-total">{formatBytes(totalBytes)}</span>
            {/* Phone only: the field above is hidden there (the bottom bar
                carries it), so the row says what it's listing instead. */}
            <span className="fx-tree-count" aria-hidden>
              {narrowed ? `${formatCount(shown.length)} of ${formatCount(all.length)}` : formatCount(all.length)} blob
              {all.length === 1 ? '' : 's'}
            </span>
            <span className="fx-blob-sort">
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
      <div className="fx-blob-body">{body}</div>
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
            <button type="button" className="fx-btn fx-btn-sm fx-blob-more" onClick={() => setLimit(limit + TILES_PAGE)}>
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
        className="fx-fd-tile fx-blob-tile"
        title={`${blob.alt ? `${blob.alt}\n` : ''}${blob.mimeType}, ${formatBytes(blob.size)}\nIn ${blob.collection}/${blob.rkey}`}
      >
        <BlobThumb blob={blob} identity={identity} />
        <span className="fx-fd-name">
          <Cid cid={blob.cid} lead={5} />
        </span>
        <span className="fx-fd-meta">
          {formatBytes(blob.size)}
          {when && (
            <>
              {' · '}
              <time dateTime={when.toISOString()}>{tileDate(when)}</time>
            </>
          )}
        </span>
      </Link>
    </li>
  );
}

/**
 * A blob as a picture of itself, the same square in a tile or a list row:
 * an image as the image, read from the PDS; a posted video as its still
 * (videoStillUrl), marked with a play badge. Anything else, and a picture
 * that won't load (a format the browser can't draw, a blob the PDS no
 * longer has), is drawn instead: a dark frame for a video, a waveform for
 * audio, the file glyph for the rest, each labelled with its extension.
 */
function BlobThumb({ blob, identity, small }: { blob: BlobRef; identity: IdentityBundle; small?: boolean }) {
  const [failed, setFailed] = useState(false);
  const kind = mediaKindOf(blob.mimeType);
  const ext = extensionOf(blob.mimeType);
  const src =
    kind === 'image'
      ? getBlobUrl(identity.pds, identity.did, blob.cid)
      : kind === 'video'
        ? videoStillUrl(identity.did, blob)
        : null;
  const pictured = src !== null && !failed;
  return (
    <span className="fx-blob-thumb" data-kind={kind} data-drawn={pictured ? undefined : ''} data-small={small || undefined}>
      {pictured ? (
        // Plain <img>: a PDS isn't one of next.config's image hosts, and a
        // thumbnail of a blob is the blob.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={blob.alt ?? ''}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : kind === 'audio' ? (
        <AudioLines aria-hidden className="fx-blob-face" />
      ) : kind === 'other' ? (
        <FileGlyph kind={ext} />
      ) : null}
      {kind === 'video' && (
        <span className="fx-blob-play" aria-hidden>
          <Play />
        </span>
      )}
      {!pictured && kind !== 'other' && <span className="fx-blob-ext">{ext}</span>}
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
      <ul className="fx-blob-list">
        <li className="fx-blob-head" aria-hidden>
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
            <li key={blob.cid} className="fx-blob-item">
              <Link
                href={recordHref(repoSeg, blob)}
                prefetch={false}
                rel="nofollow"
                className="fx-blob-row"
                title={blob.alt ?? undefined}
              >
                <span className="fx-blob-pic">
                  <BlobThumb blob={blob} identity={identity} small />
                </span>
                <span className="fx-blob-id">
                  <Cid cid={blob.cid} lead={8} />
                  <span className="fx-blob-type">{blob.mimeType}</span>
                </span>
                <span className="fx-blob-size">{formatBytes(blob.size)}</span>
                <span className="fx-blob-used">
                  <span className="fx-blob-nsid">{blob.collection}</span>
                  {blob.refs > 1 && (
                    <span className="fx-blob-also" title={`Used by ${blob.refs} records`}>
                      +{blob.refs - 1}
                    </span>
                  )}
                </span>
                <span className="fx-blob-when">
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
                className="fx-blob-open"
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
        <button type="button" className="fx-btn fx-btn-sm fx-blob-more" onClick={() => setLimit(limit + ROWS_PAGE)}>
          Show more ({formatCount(blobs.length - limit)} left)
        </button>
      )}
    </>
  );
}
