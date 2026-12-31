'use client';

import { useEffect, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { Segmented } from '@/components/explore/lexicons/primitives';
import LexiconFavicon from '@/components/explore/tabs/LexiconFavicon';
import { formatBytes } from '@/lib/tools/carFormat';
import {
  periodTotals,
  type AppSummary,
  type CollectionSummary,
  type Period,
  type RepoSummary,
} from '@/lib/repoStats';

/**
 * The Stats tab's charts of a repository's export (lib/repoStats.ts):
 *
 *   Records over time   columns, one per period, of the records written then.
 *   Apps over time      a row per app, a cell per period, shaded by how busy
 *                       the app was against its own busiest period, so a
 *                       small app's pattern shows beside a large one's.
 *   Where the records are  ranked bars by app or collection, by count or size.
 *
 * One hue throughout, the theme's accent: none of these needs color to tell
 * series apart, so none of them uses it for that. Picking an app or a
 * collection in the list (or an app's row in the grid) highlights it: its
 * share of each column in the accent over the rest in gray, its row in the
 * grid. Every chart has its numbers in a table behind a disclosure, and the
 * columns read out one period at a time from the keyboard.
 *
 * The two timelines share their columns and the label gutter, so a period
 * lines up from one chart to the next.
 */

/** What is highlighted: an app (`app.bsky`) or a collection (`app.bsky.feed.post`). */
export type Focus = { kind: 'app' | 'collection'; key: string } | null;

export const nf = new Intl.NumberFormat();
// Two decimals, so a tick halfway to 2.5K reads 1.25K rather than a rounded 1.3K.
export const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 2 });
const monthYear = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' });
const monthOnly = new Intl.DateTimeFormat(undefined, { month: 'short' });
const dayMonth = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
export const fullDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${nf.format(count)} ${count === 1 ? one : many}`;
}

export function percent(share: number): string {
  if (share > 0 && share < 0.01) return '<1%';
  return `${Math.round(share * 100)}%`;
}

/** A period by name: "Nov 2024", "Week of 3 Mar 2025", "3 Mar 2025". */
export function periodName(start: number, period: Period): string {
  if (period === 'month') return monthYear.format(start);
  if (period === 'week') return `Week of ${fullDay.format(start)}`;
  return fullDay.format(start);
}

/** The collections a highlight covers. */
export function focusRows(summary: RepoSummary, focus: Focus): CollectionSummary[] {
  if (!focus) return [];
  return summary.collections.filter((c) => (focus.kind === 'app' ? c.app : c.nsid) === focus.key);
}

/** The app a highlight belongs to, for the grid's rows. */
function focusApp(focus: Focus): string | null {
  if (!focus) return null;
  if (focus.kind === 'app') return focus.key;
  const segments = focus.key.split('.');
  return segments.length >= 2 ? `${segments[0]}.${segments[1]}` : focus.key;
}

/** A round top for the axis: 1, 2, 2.5 or 5 times a power of ten. */
export function niceCeil(value: number): number {
  if (value <= 1) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const fraction = value / power;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return nice * power;
}

/** A column's height, with a floor so one record still shows against thousands. */
export function barHeight(count: number, top: number): string {
  return `max(2px, ${((count / top) * 100).toFixed(2)}%)`;
}

type AxisLabel = { index: number; text: string; right: boolean };

/** Roughly how wide a label is at the axis's 11px, with a little air. */
const labelWidth = (text: string) => text.length * 6.6 + 8;

/**
 * Where the time axis is labeled, for an axis `width` pixels wide.
 *
 * The first column says when the axis starts; Januaries carry the year;
 * months, week starts or days fill in after. Labels are placed in that order
 * of importance and one that would touch a label already placed is dropped,
 * so a phone gets fewer labels rather than overlapping ones. Near the right
 * edge a label ends at its column instead of starting there, so it never
 * runs past the card.
 */
function axisLabels(periods: readonly number[], period: Period, width: number): AxisLabel[] {
  const n = periods.length;
  if (n === 0) return [];
  const first: { index: number; text: string }[] = [];
  const years: { index: number; text: string }[] = [];
  const rest: { index: number; text: string }[] = [];
  periods.forEach((start, index) => {
    const date = new Date(start);
    const previous = index > 0 ? new Date(periods[index - 1]) : null;
    if (period === 'month') {
      if (date.getMonth() === 0) years.push({ index, text: String(date.getFullYear()) });
      else if (n <= 24) rest.push({ index, text: monthOnly.format(date) });
    } else if (period === 'week') {
      if (previous && previous.getMonth() !== date.getMonth()) {
        (date.getMonth() === 0 ? years : rest).push({
          index,
          text: date.getMonth() === 0 ? monthYear.format(date) : monthOnly.format(date),
        });
      }
    } else if (index > 0 && index % 7 === 0) {
      rest.push({ index, text: dayMonth.format(date) });
    }
  });
  if (years[0]?.index !== 0) {
    first.push({ index: 0, text: period === 'day' ? dayMonth.format(periods[0]) : monthYear.format(periods[0]) });
  }

  const placed: (AxisLabel & { x0: number; x1: number })[] = [];
  for (const label of [...first, ...years, ...rest]) {
    const right = label.index / n > 0.85;
    const w = labelWidth(label.text);
    const x0 = right ? ((label.index + 1) / n) * width - w : (label.index / n) * width;
    const x1 = x0 + w;
    if (x0 < 0 || x1 > width + 1) continue;
    if (placed.some((p) => x0 < p.x1 && p.x0 < x1)) continue;
    placed.push({ ...label, right, x0, x1 });
  }
  return placed.sort((a, b) => a.index - b.index);
}

/** The width of an element, kept up to date as it resizes. */
function useWidth(): [(node: HTMLElement | null) => void, number] {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [setNode, width];
}

export function TimeAxis({ periods, period }: { periods: readonly number[]; period: Period }) {
  const n = periods.length;
  const [ref, measured] = useWidth();
  // Until the axis has been measured, assume a roomy one; it is measured
  // before anything is painted in most browsers.
  const width = measured || n * 14;
  return (
    <div className="fx-rs-row" aria-hidden>
      <span />
      <div className="fx-rs-xaxis" ref={ref}>
        {axisLabels(periods, period, width).map((label) => (
          <span
            key={label.index}
            style={
              label.right ? { right: `${(1 - (label.index + 1) / n) * 100}%` } : { left: `${(label.index / n) * 100}%` }
            }
          >
            {label.text}
          </span>
        ))}
      </div>
    </div>
  );
}

/** A chart's numbers as a table, closed until asked for. */
export function TableView({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="fx-rs-table">
      <summary>{summary}</summary>
      <div className="fx-rs-table-scroll">
        <table>{children}</table>
      </div>
    </details>
  );
}

/** The index a pointer is over, across `n` equal columns of the element. */
function columnAt(event: PointerEvent<HTMLElement>, n: number): number {
  const rect = event.currentTarget.getBoundingClientRect();
  const x = (event.clientX - rect.left) / rect.width;
  return Math.min(n - 1, Math.max(0, Math.floor(x * n)));
}

/**
 * Which of a timeline's `n` columns is being read: the one under the
 * pointer, or the one stepped to with the arrow keys (Home and End for the
 * ends, Escape to let go). Returns it with the props its plot needs.
 */
export function useColumnCursor(n: number, label: string) {
  const [active, setActive] = useState<number | null>(null);
  const shown = active !== null && active < n ? active : null;

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const from = shown ?? n - 1;
    const next =
      event.key === 'ArrowLeft'
        ? Math.max(0, from - 1)
        : event.key === 'ArrowRight'
          ? Math.min(n - 1, from + 1)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? n - 1
              : null;
    if (next === null) {
      if (event.key === 'Escape') setActive(null);
      return;
    }
    event.preventDefault();
    setActive(next);
  }

  return {
    shown,
    plotProps: {
      tabIndex: 0,
      role: 'group',
      'aria-label': label,
      onPointerMove: (event: PointerEvent<HTMLDivElement>) => setActive(columnAt(event, n)),
      onPointerLeave: () => setActive(null),
      onKeyDown,
      onBlur: () => setActive(null),
    },
  };
}

/** A plot's y axis and its grid lines, for counts up to `top`. */
export function axisTicks(top: number): number[] {
  return top >= 2 ? [0, top / 2, top] : [0, top];
}

/* -------------------------------------------------------------------------- *
 * Records over time
 * -------------------------------------------------------------------------- */

export function RecordsOverTime({ summary, focus }: { summary: RepoSummary; focus: Focus }) {
  const { periods, period } = summary;
  const n = periods.length;
  const { shown, plotProps } = useColumnCursor(
    n,
    `Records by ${period}. The arrow keys read one ${period} at a time.`,
  );

  const totals = periodTotals(summary.collections, n);
  const picked = focus ? periodTotals(focusRows(summary, focus), n) : null;
  const top = niceCeil(Math.max(0, ...totals));
  const ticks = axisTicks(top);

  return (
    <figure className="fx-rs-card">
      <figcaption className="fx-rs-card-head">
        <h3>Records over time</h3>
        <p className="fx-rs-readout" aria-live="polite">
          {shown === null ? (
            <>
              {plural(summary.placed, 'record')} by the {period} each was written
              {picked && focus ? (
                <>
                  , <span className="fx-rs-key" aria-hidden /> {focus.key} highlighted
                </>
              ) : null}
            </>
          ) : (
            <>
              <strong>{nf.format(totals[shown])}</strong> {totals[shown] === 1 ? 'record' : 'records'} ·{' '}
              {periodName(periods[shown], period)}
              {picked && focus ? (
                <>
                  {' '}
                  · <span className="fx-rs-key" aria-hidden /> <strong>{nf.format(picked[shown])}</strong> {focus.key}
                </>
              ) : null}
            </>
          )}
        </p>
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
          <div className="fx-rs-cols" data-focus={picked ? '' : undefined} aria-hidden>
            {totals.map((count, i) => (
              <span key={periods[i]} className="fx-rs-col" data-active={shown === i || undefined}>
                {count > 0 && <i style={{ height: barHeight(count, top) }} />}
                {picked && picked[i] > 0 && <b style={{ height: barHeight(picked[i], top) }} />}
              </span>
            ))}
          </div>
        </div>
      </div>
      <TimeAxis periods={periods} period={period} />

      <TableView summary={`Table: records by ${period}`}>
        <thead>
          <tr>
            <th scope="col">{period === 'month' ? 'Month' : period === 'week' ? 'Week' : 'Day'}</th>
            <th scope="col">Records</th>
            {focus && <th scope="col">{focus.key}</th>}
          </tr>
        </thead>
        <tbody>
          {periods.map((start, i) => (
            <tr key={start}>
              <th scope="row">{periodName(start, period)}</th>
              <td>{nf.format(totals[i])}</td>
              {picked && <td>{nf.format(picked[i])}</td>}
            </tr>
          ))}
        </tbody>
      </TableView>
    </figure>
  );
}

/* -------------------------------------------------------------------------- *
 * Apps over time
 * -------------------------------------------------------------------------- */

/** Rows the grid draws before folding the rest into one. */
const GRID_APPS = 8;

type GridRow = { key: string; label: string; other: boolean; app: AppSummary };

/** How dark a cell is: its count against the row's busiest, on a square-root scale. */
function cellLevel(count: number, most: number): number {
  if (count <= 0 || most <= 0) return 0;
  const r = Math.sqrt(count / most);
  return r <= 0.25 ? 1 : r <= 0.5 ? 2 : r <= 0.75 ? 3 : 4;
}

function busiest(counts: readonly number[]): number {
  let best = 0;
  for (let i = 1; i < counts.length; i++) if (counts[i] > counts[best]) best = i;
  return best;
}

export function AppsOverTime({
  summary,
  apps,
  focus,
  onFocus,
}: {
  summary: RepoSummary;
  apps: AppSummary[];
  focus: Focus;
  onFocus: (focus: Focus) => void;
}) {
  const { periods, period } = summary;
  const n = periods.length;
  const [hover, setHover] = useState<{ row: number; col: number } | null>(null);

  // The biggest apps, then shown in the order they arrived in the repo.
  const dated = apps.filter((app) => app.first !== null);
  const kept = dated
    .slice(0, GRID_APPS)
    .sort((a, b) => (a.first ?? 0) - (b.first ?? 0));
  const rest = dated.slice(GRID_APPS);
  const rows: GridRow[] = kept.map((app) => ({ key: app.app, label: app.app, other: false, app }));
  if (rest.length > 0) {
    const counts = periodTotals(rest, n);
    rows.push({
      key: '(other)',
      label: plural(rest.length, 'other app'),
      other: true,
      app: {
        app: '(other)',
        records: rest.reduce((sum, a) => sum + a.records, 0),
        bytes: rest.reduce((sum, a) => sum + a.bytes, 0),
        counts,
        undated: 0,
        first: Math.min(...rest.map((a) => a.first ?? Infinity)),
        last: Math.max(...rest.map((a) => a.last ?? -Infinity)),
        collections: rest.reduce((sum, a) => sum + a.collections, 0),
      },
    });
  }
  const highlighted = focusApp(focus);
  const shown = hover && hover.row < rows.length && hover.col < n ? hover : null;

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const cell = (event.target as Element).closest?.('[data-col]') as HTMLElement | null;
    if (!cell) return setHover(null);
    setHover({ row: Number(cell.dataset.row), col: Number(cell.dataset.col) });
  }

  return (
    <figure className="fx-rs-card">
      <figcaption className="fx-rs-card-head">
        <h3>Apps over time</h3>
        <p className="fx-rs-readout" aria-live="polite">
          {shown ? (
            <>
              <strong>{nf.format(rows[shown.row].app.counts[shown.col])}</strong>{' '}
              {rows[shown.row].app.counts[shown.col] === 1 ? 'record' : 'records'} · {rows[shown.row].label} ·{' '}
              {periodName(periods[shown.col], period)}
            </>
          ) : (
            <>Each app&rsquo;s records by {period}, shaded against its own busiest {period}</>
          )}
        </p>
      </figcaption>

      <div className="fx-rs-heat" onPointerMove={onPointerMove} onPointerLeave={() => setHover(null)}>
        {rows.map((row, r) => {
          const most = Math.max(0, ...row.app.counts);
          const on = !row.other && highlighted === row.key;
          return (
            <div
              key={row.key}
              className="fx-rs-row fx-rs-heat-row"
              data-on={on || undefined}
              data-dim={(highlighted !== null && !on) || undefined}
            >
              {row.other ? (
                <span className="fx-rs-heat-name" data-other>
                  {row.label}
                </span>
              ) : (
                <button
                  type="button"
                  className="fx-rs-heat-name"
                  aria-pressed={on}
                  title={`${row.label}: ${plural(row.app.records, 'record')}. Highlight it.`}
                  onClick={() => onFocus(on ? null : { kind: 'app', key: row.key })}
                >
                  <LexiconFavicon prefix={row.key} />
                  <span>{row.label}</span>
                </button>
              )}
              <div className="fx-rs-heat-cells" aria-hidden>
                {row.app.counts.map((count, c) => (
                  <span
                    key={periods[c]}
                    data-row={r}
                    data-col={c}
                    data-level={cellLevel(count, most)}
                    data-active={(shown?.row === r && shown.col === c) || undefined}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <TimeAxis periods={periods} period={period} />

      <TableView summary="Table: when each app was used">
        <thead>
          <tr>
            <th scope="col">App</th>
            <th scope="col">Records</th>
            <th scope="col">First</th>
            <th scope="col">Latest</th>
            <th scope="col">Busiest {period}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const best = busiest(row.app.counts);
            return (
              <tr key={row.key}>
                <th scope="row">{row.label}</th>
                <td>{nf.format(row.app.records)}</td>
                <td>{row.app.first !== null ? fullDay.format(row.app.first) : '—'}</td>
                <td>{row.app.last !== null ? fullDay.format(row.app.last) : '—'}</td>
                <td>
                  {periodName(periods[best], period)} ({nf.format(row.app.counts[best] ?? 0)})
                </td>
              </tr>
            );
          })}
        </tbody>
      </TableView>
    </figure>
  );
}

/* -------------------------------------------------------------------------- *
 * Where the records are
 * -------------------------------------------------------------------------- */

type ShareBy = 'app' | 'collection';
type Measure = 'records' | 'bytes';

/** Rows the list shows before "Show all". */
const SHARES_SHOWN = 10;

export function RecordShares({
  summary,
  apps,
  repo,
  focus,
  onFocus,
}: {
  summary: RepoSummary;
  apps: AppSummary[];
  /** The repo's path segment, for links to its collections. */
  repo: string;
  focus: Focus;
  onFocus: (focus: Focus) => void;
}) {
  const [by, setBy] = useState<ShareBy>('collection');
  const [measure, setMeasure] = useState<Measure>('records');
  const [all, setAll] = useState(false);

  const rows = (
    by === 'app'
      ? apps.map((a) => ({ key: a.app, app: a.app, records: a.records, bytes: a.bytes }))
      : summary.collections.map((c) => ({ key: c.nsid, app: c.app, records: c.records, bytes: c.bytes }))
  ).sort((a, b) => b[measure] - a[measure] || (a.key < b.key ? -1 : 1));
  const total = measure === 'records' ? summary.records : summary.recordBytes;
  const most = rows[0]?.[measure] ?? 0;
  const visible = all ? rows : rows.slice(0, SHARES_SHOWN);
  const format = (value: number) => (measure === 'records' ? nf.format(value) : formatBytes(value));
  const what = `${measure === 'records' ? 'the records' : 'the record data'}${
    summary.year !== null ? ` written in ${summary.year}` : ''
  }`;
  const unit = by === 'app' ? 'app' : 'collection';

  let headline = '';
  if (rows.length === 1) {
    headline = `Every record is in ${rows[0].key}.`;
  } else if (rows.length > 1 && total > 0) {
    const lead = rows[0][measure] / total;
    headline = `${rows[0].key} holds ${percent(lead)} of ${what}; the other ${plural(rows.length - 1, unit)} share the rest.`;
  }

  return (
    <section className="fx-rs-card" aria-labelledby="fx-rs-shares-title">
      <div className="fx-rs-card-head fx-rs-shares-head">
        <div>
          <h3 id="fx-rs-shares-title">Where the records are</h3>
          <p className="fx-rs-readout">{headline}</p>
        </div>
        <div className="fx-rs-shares-controls">
          <Segmented
            ariaLabel="Group by"
            options={[
              { value: 'collection', label: 'Collections' },
              { value: 'app', label: 'Apps' },
            ]}
            value={by}
            onChange={setBy}
          />
          <Segmented
            ariaLabel="Measure by"
            options={[
              { value: 'records', label: 'Records' },
              { value: 'bytes', label: 'Size' },
            ]}
            value={measure}
            onChange={setMeasure}
          />
        </div>
      </div>

      <ol className="fx-rs-shares" data-focus={focus ? '' : undefined}>
        {visible.map((row) => {
          const on = focus?.kind === by && focus.key === row.key;
          const value = row[measure];
          return (
            <li key={row.key} className="fx-rs-share" data-on={on || undefined}>
              <button
                type="button"
                className="fx-rs-share-main"
                aria-pressed={on}
                title={`${row.key}: ${plural(row.records, 'record')}, ${formatBytes(row.bytes)}. ${
                  on ? 'Stop highlighting it.' : 'Highlight it in the timelines.'
                }`}
                onClick={() => onFocus(on ? null : { kind: by, key: row.key })}
              >
                <span className="fx-rs-share-name">
                  <LexiconFavicon prefix={row.app} />
                  <span>{row.key}</span>
                </span>
                <span className="fx-rs-share-bar" aria-hidden>
                  <span style={{ width: `${most > 0 ? Math.max(0.75, (value / most) * 100) : 0}%` }} />
                </span>
                <span className="fx-rs-share-value">{format(value)}</span>
                <span className="fx-rs-share-pct">{total > 0 ? percent(value / total) : '—'}</span>
              </button>
              {by === 'collection' ? (
                <Link
                  href={`/explore/${repo}/${row.key}`}
                  prefetch={false}
                  className="fx-rs-share-open"
                  aria-label={`Open ${row.key}`}
                  title={`Open ${row.key}`}
                >
                  <ArrowUpRight size={14} aria-hidden />
                </Link>
              ) : (
                <span className="fx-rs-share-open" aria-hidden />
              )}
            </li>
          );
        })}
      </ol>
      {rows.length > SHARES_SHOWN && (
        <button type="button" className="fx-btn fx-btn-sm fx-rs-more" onClick={() => setAll(!all)}>
          {all ? `Show the top ${SHARES_SHOWN}` : `Show all ${plural(rows.length, unit)}`}
        </button>
      )}
    </section>
  );
}
