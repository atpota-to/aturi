'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Segmented } from '@/components/explore/lexicons/primitives';
import LexiconFavicon from '@/components/explore/tabs/LexiconFavicon';
import { formatBytes } from '@/lib/tools/carFormat';
import type { MediaKind, RepoSummary } from '@/lib/repoStats';
import {
  TableView,
  TimeAxis,
  axisTicks,
  barHeight,
  compact,
  nf,
  niceCeil,
  percent,
  periodName,
  plural,
  useColumnCursor,
} from './RepoCharts';

/**
 * The Stats tab's panels past the three timelines (RepoCharts.tsx), each
 * read off the same summary (lib/repoStats.ts) and so following the year
 * picked above them:
 *
 *   Footprint            how many apps (or collections) the account had
 *                        written to by the end of each period, the
 *                        period's newcomers in the accent.
 *   Media beside the repo  the blobs records point to, which live on the
 *                        PDS but not in the export, by kind or collection,
 *                        against the export's own size.
 *   Posts                Bluesky posts by what they are (new, replies,
 *                        threads carried on) and what they carry.
 *   Alt text             how many images in posts are described, by year.
 *
 * The same marks as the timelines: one hue, gray for context, ranked bars
 * square where they start and rounded where they end, a table under each.
 */

/** Names in a list, cut short: "a, b, c and 4 more". */
function namesOf(names: readonly string[], most = 3): string {
  if (names.length <= most) {
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
  }
  return `${names.slice(0, most).join(', ')} and ${names.length - most} more`;
}

/* -------------------------------------------------------------------------- *
 * Footprint
 * -------------------------------------------------------------------------- */

type FootprintBy = 'apps' | 'collections';

export function Footprint({ summary }: { summary: RepoSummary }) {
  const [by, setBy] = useState<FootprintBy>('apps');
  const { periods, period, footprint, year } = summary;
  const n = periods.length;
  const totals = by === 'apps' ? footprint.apps : footprint.collections;
  const added = by === 'apps' ? footprint.newApps : footprint.newCollections;
  const unit = by === 'apps' ? 'app' : 'collection';
  const { shown, plotProps } = useColumnCursor(
    n,
    `${unit === 'app' ? 'Apps' : 'Collections'} written to by each ${period}. The arrow keys read one ${period} at a time.`,
  );

  const top = niceCeil(Math.max(0, ...totals));
  const ticks = axisTicks(top);
  const end = totals[n - 1] ?? 0;
  const newcomers = added.reduce((sum, names) => sum + names.length, 0);
  // Apps with no dated record can't be placed; say how many, over the whole life.
  const everything =
    by === 'apps'
      ? new Set(summary.collections.map((c) => c.app)).size
      : summary.collections.length;
  const unplaced = year === null ? Math.max(0, everything - end) : 0;

  return (
    <figure className="fx-rs-card">
      <figcaption className="fx-rs-card-head fx-rs-shares-head">
        <div>
          <h3>Footprint</h3>
          <p className="fx-rs-readout" aria-live="polite">
            {shown === null ? (
              year === null ? (
                <>
                  <strong>{nf.format(end)}</strong> {end === 1 ? unit : `${unit}s`} written to over time;{' '}
                  <span className="fx-rs-key" aria-hidden /> each {period}&rsquo;s newcomers
                </>
              ) : (
                <>
                  <strong>{nf.format(end)}</strong> {end === 1 ? unit : `${unit}s`} by the end of {year},{' '}
                  {nf.format(newcomers)} of them new that year; <span className="fx-rs-key" aria-hidden /> each{' '}
                  {period}&rsquo;s newcomers
                </>
              )
            ) : (
              <>
                {periodName(periods[shown], period)} · <strong>{nf.format(totals[shown])}</strong> so far
                {added[shown].length > 0 ? (
                  <>
                    {' '}
                    · <span className="fx-rs-key" aria-hidden /> {added[shown].length} new: {namesOf(added[shown])}
                  </>
                ) : (
                  ' · none new'
                )}
              </>
            )}
          </p>
        </div>
        <div className="fx-rs-shares-controls">
          <Segmented
            ariaLabel="Count"
            options={[
              { value: 'apps', label: 'Apps' },
              { value: 'collections', label: 'Collections' },
            ]}
            value={by}
            onChange={setBy}
          />
        </div>
      </figcaption>

      <div className="fx-rs-row fx-rs-plotrow">
        <div className="fx-rs-yaxis" aria-hidden>
          {ticks.map((tick) => (
            <span key={tick} style={{ bottom: `${(tick / top) * 100}%` }}>
              {compact.format(tick)}
            </span>
          ))}
        </div>
        <div className="fx-rs-plot" {...plotProps}>
          <div className="fx-rs-grid" aria-hidden>
            {ticks.map((tick) => (
              <span key={tick} style={{ bottom: `${(tick / top) * 100}%` }} />
            ))}
          </div>
          {/* What was already there in gray; the period's newcomers stacked
              on it in the accent, a 2px gap between. */}
          <div className="fx-rs-cols" data-focus="" aria-hidden>
            {totals.map((total, i) => {
              const fresh = added[i].length;
              const before = total - fresh;
              return (
                <span key={periods[i]} className="fx-rs-col" data-active={shown === i || undefined}>
                  {before > 0 && <i style={{ height: barHeight(before, top) }} />}
                  {fresh > 0 && (
                    <b
                      style={{
                        bottom: before > 0 ? `calc(${((before / top) * 100).toFixed(2)}% + 2px)` : 0,
                        height: barHeight(fresh, top),
                      }}
                    />
                  )}
                </span>
              );
            })}
          </div>
        </div>
      </div>
      <TimeAxis periods={periods} period={period} />
      {unplaced > 0 && (
        <p className="fx-rs-card-note">
          {plural(unplaced, `more ${unit}`, `more ${unit}s`)} {unplaced === 1 ? 'holds' : 'hold'} only records with
          no date, so {unplaced === 1 ? 'it isn’t' : 'they aren’t'} placed here.
        </p>
      )}

      <TableView summary={`Table: when each ${unit} was first written to`}>
        <thead>
          <tr>
            <th scope="col">{period === 'month' ? 'Month' : period === 'week' ? 'Week' : 'Day'}</th>
            <th scope="col">So far</th>
            <th scope="col">New</th>
          </tr>
        </thead>
        <tbody>
          {periods.map((start, i) =>
            added[i].length > 0 ? (
              <tr key={start}>
                <th scope="row">{periodName(start, period)}</th>
                <td>{nf.format(totals[i])}</td>
                <td className="fx-rs-wrap">{added[i].join(', ')}</td>
              </tr>
            ) : null,
          )}
        </tbody>
      </TableView>
    </figure>
  );
}

/* -------------------------------------------------------------------------- *
 * Media beside the repo
 * -------------------------------------------------------------------------- */

const KIND_NAME: Record<MediaKind, string> = {
  image: 'Images',
  video: 'Videos',
  audio: 'Audio',
  other: 'Other files',
};
const KIND_NOUN: Record<MediaKind, [string, string]> = {
  image: ['image', 'images'],
  video: ['video', 'videos'],
  audio: ['audio file', 'audio files'],
  other: ['other file', 'other files'],
};

/** Rows the collection list shows before "Show all". */
const MEDIA_SHOWN = 8;

type MediaRow = { key: string; name: string; app?: string; files: number | null; bytes: number; reference?: boolean };

/** How the blobs compare with the export, in words. */
function againstExport(bytes: number, exportBytes: number): string {
  const ratio = bytes / exportBytes;
  const size = formatBytes(exportBytes);
  if (ratio >= 2) return `${ratio < 10 ? ratio.toFixed(1) : nf.format(Math.round(ratio))} times the size of the ${size} export`;
  if (ratio >= 0.5) return `about the size of the ${size} export`;
  return `less than the ${size} export`;
}

export function MediaPanel({ summary, blobsHref }: { summary: RepoSummary; blobsHref: string }) {
  const [by, setBy] = useState<'kind' | 'collection'>('kind');
  const [all, setAll] = useState(false);
  const { media, year } = summary;

  const kinds = media.kinds.map((k) => plural(k.blobs, KIND_NOUN[k.kind][0], KIND_NOUN[k.kind][1]));
  const list = kinds.length > 1 ? `${kinds.slice(0, -1).join(', ')} and ${kinds.at(-1)}` : kinds[0];
  const headline =
    media.blobs === 0
      ? year === null
        ? 'No record here points to a blob, so this account keeps no images, video or other files on its PDS.'
        : `No record written in ${year} points to a blob.`
      : year === null
        ? `Records point to ${list}: ${formatBytes(media.bytes)} kept on the PDS beside the repo, ${againstExport(
            media.bytes,
            summary.exportBytes,
          )}, which holds only references to them.`
        : `Records written in ${year} point to ${list}: ${formatBytes(media.bytes)} kept on the PDS.`;

  const rows: MediaRow[] =
    by === 'kind'
      ? media.kinds.map((k) => ({ key: k.kind, name: KIND_NAME[k.kind], files: k.blobs, bytes: k.bytes }))
      : media.collections.map((c) => ({ key: c.nsid, name: c.nsid, app: c.app, files: c.blobs, bytes: c.bytes }));
  // For scale, the export itself, in gray among them.
  if (by === 'kind' && year === null && media.blobs > 0) {
    rows.push({ key: '(export)', name: 'The export itself', files: null, bytes: summary.exportBytes, reference: true });
    rows.sort((a, b) => b.bytes - a.bytes);
  }
  const visible = all || by === 'kind' ? rows : rows.slice(0, MEDIA_SHOWN);
  const most = Math.max(0, ...rows.map((r) => r.bytes));

  return (
    <section className="fx-rs-card" aria-labelledby="fx-rs-media-title">
      <div className="fx-rs-card-head fx-rs-shares-head">
        <div>
          <h3 id="fx-rs-media-title">Media beside the repo</h3>
          <p className="fx-rs-readout">{headline}</p>
        </div>
        {media.blobs > 0 && (
          <div className="fx-rs-shares-controls">
            <Segmented
              ariaLabel="Group by"
              options={[
                { value: 'kind', label: 'Kinds' },
                { value: 'collection', label: 'Collections' },
              ]}
              value={by}
              onChange={setBy}
            />
          </div>
        )}
      </div>

      {media.blobs > 0 && (
        <>
          <ol className="fx-rs-shares" data-static="">
            {visible.map((row) => (
              <li key={row.key} className="fx-rs-share" data-reference={row.reference || undefined}>
                <div
                  className="fx-rs-share-main"
                  title={`${row.name}: ${row.files !== null ? `${plural(row.files, 'file')}, ` : ''}${formatBytes(row.bytes)}`}
                >
                  <span className="fx-rs-share-name">
                    {row.app && <LexiconFavicon prefix={row.app} />}
                    <span data-plain={by === 'kind' || undefined}>{row.name}</span>
                    {row.files !== null && <em>{compact.format(row.files)}</em>}
                  </span>
                  <span className="fx-rs-share-bar" aria-hidden>
                    <span style={{ width: `${most > 0 ? Math.max(0.75, (row.bytes / most) * 100) : 0}%` }} />
                  </span>
                  <span className="fx-rs-share-value">{formatBytes(row.bytes)}</span>
                  <span className="fx-rs-share-pct">
                    {row.reference || media.bytes === 0 ? '' : percent(row.bytes / media.bytes)}
                  </span>
                </div>
              </li>
            ))}
          </ol>
          {by === 'collection' && rows.length > MEDIA_SHOWN && (
            <button type="button" className="fx-btn fx-btn-sm fx-rs-more" onClick={() => setAll(!all)}>
              {all ? `Show the top ${MEDIA_SHOWN}` : `Show all ${plural(rows.length, 'collection')}`}
            </button>
          )}
          <p className="fx-rs-card-note">
            Sizes are what the records say of their blobs; a blob two records share is counted once.{' '}
            <Link href={blobsHref} prefetch={false}>
              Browse them on the Blobs tab
            </Link>
          </p>
        </>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- *
 * Posts
 * -------------------------------------------------------------------------- */

/** About how many words a novel runs to, for a sense of scale. */
const NOVEL_WORDS = 90_000;

type PostRow = { key: string; label: string; count: number };

function PostRows({ title, rows, posts }: { title: string; rows: PostRow[]; posts: number }) {
  return (
    <div className="fx-rs-posts-group">
      <h4>{title}</h4>
      <ol className="fx-rs-shares" data-static="">
        {rows.map((row) => (
          <li key={row.key} className="fx-rs-share">
            <div className="fx-rs-share-main" title={`${row.label}: ${plural(row.count, 'post')}`}>
              <span className="fx-rs-share-name">
                <span data-plain="">{row.label}</span>
              </span>
              <span className="fx-rs-share-bar" aria-hidden>
                {row.count > 0 && <span style={{ width: `${Math.max(0.75, (row.count / posts) * 100)}%` }} />}
              </span>
              <span className="fx-rs-share-value">{nf.format(row.count)}</span>
              <span className="fx-rs-share-pct">{percent(row.count / posts)}</span>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function PostsPanel({ summary }: { summary: RepoSummary }) {
  const p = summary.posts;
  if (!p) return null;
  const byCount = (a: PostRow, b: PostRow) => b.count - a.count;
  const kinds: PostRow[] = [
    { key: 'replies', label: 'Replies to others', count: p.replies },
    { key: 'new', label: 'New posts', count: p.newPosts },
    { key: 'threads', label: 'Continuing own threads', count: p.threads },
  ].sort(byCount);
  const carries: PostRow[] = [
    { key: 'quotes', label: 'Quote a post', count: p.quotes },
    { key: 'images', label: 'Images', count: p.withImages },
    { key: 'links', label: 'A link card', count: p.withLinks },
    { key: 'video', label: 'Video', count: p.withVideo },
    { key: 'text', label: 'Text only', count: p.textOnly },
  ].sort(byCount);
  const parts = kinds.map((k) => `${percent(k.count / p.posts)} ${k.label.toLowerCase()}`);
  const novels = p.words / NOVEL_WORDS;

  return (
    <section className="fx-rs-card" aria-labelledby="fx-rs-posts-title">
      <div className="fx-rs-card-head">
        <h3 id="fx-rs-posts-title">Posts</h3>
        <p className="fx-rs-readout">
          <strong>{nf.format(p.posts)}</strong> Bluesky {p.posts === 1 ? 'post' : 'posts'}
          {summary.year !== null ? ` written in ${summary.year}` : ''}: {parts.slice(0, -1).join(', ')} and {parts.at(-1)}.
        </p>
      </div>
      <dl className="fx-rs-minis">
        <div>
          <dt>Words</dt>
          <dd>{nf.format(p.words)}</dd>
          <dd>
            {novels >= 1.5
              ? `about ${nf.format(Math.round(novels))} novels’ worth`
              : `${nf.format(Math.round(p.words / p.posts))} a post on average`}
          </dd>
        </div>
        <div>
          <dt>Median length</dt>
          <dd>{plural(p.medianChars, 'character')}</dd>
          <dd>of the 300 a post allows</dd>
        </div>
        <div>
          <dt>At the limit</dt>
          <dd>{plural(p.nearLimit, 'post')}</dd>
          <dd>within 5 characters of 300</dd>
        </div>
      </dl>
      <div className="fx-rs-posts">
        <PostRows title="What they are" rows={kinds} posts={p.posts} />
        <PostRows title="What they carry" rows={carries} posts={p.posts} />
      </div>
      <p className="fx-rs-card-note">
        A post can carry more than one thing, a quote with images say, so the second list adds up to more than all of
        them.
      </p>
    </section>
  );
}

/* -------------------------------------------------------------------------- *
 * Alt text
 * -------------------------------------------------------------------------- */

export function AltTextPanel({ summary }: { summary: RepoSummary }) {
  const p = summary.posts;
  const years = p?.altByYear ?? [];
  if (!p || years.length === 0) return null;
  const { year } = summary;
  const headline =
    p.images === 0
      ? `No images were posted in ${year}.`
      : `${percent(p.alts / p.images)} of the ${plural(p.images, 'image')} ${
          year === null ? 'in posts' : `posted in ${year}`
        } ${p.images === 1 ? 'has' : 'have'} alt text, the description read out to people who can’t see ${
          p.images === 1 ? 'it' : 'them'
        }.`;

  return (
    <figure className="fx-rs-card">
      <figcaption className="fx-rs-card-head">
        <h3>Alt text on post images</h3>
        <p className="fx-rs-readout">{headline}</p>
      </figcaption>
      <div className="fx-rs-alt" data-focus={year !== null ? '' : undefined} aria-hidden>
        {years.map((y) => {
          const share = y.images > 0 ? y.alts / y.images : 0;
          return (
            <div key={y.year} className="fx-rs-alt-col" data-on={y.year === year || undefined}>
              <span className="fx-rs-alt-value">{percent(share)}</span>
              <span className="fx-rs-alt-track">
                <i style={{ height: `max(2px, ${(share * 100).toFixed(1)}%)` }} />
              </span>
              <span className="fx-rs-alt-year">{y.year}</span>
            </div>
          );
        })}
      </div>
      <TableView summary="Table: alt text by year">
        <thead>
          <tr>
            <th scope="col">Year</th>
            <th scope="col">Images</th>
            <th scope="col">With alt text</th>
            <th scope="col">Share</th>
          </tr>
        </thead>
        <tbody>
          {years.map((y) => (
            <tr key={y.year}>
              <th scope="row">{y.year}</th>
              <td>{nf.format(y.images)}</td>
              <td>{nf.format(y.alts)}</td>
              <td>{percent(y.images > 0 ? y.alts / y.images : 0)}</td>
            </tr>
          ))}
        </tbody>
      </TableView>
    </figure>
  );
}
