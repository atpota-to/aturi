'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import AccountStats, { type RepoSizeState } from '@/components/account/AccountStats';
import { Segmented } from '@/components/explore/lexicons/primitives';
import { appsOf, summarize, yearsOf, type RepoIndex } from '@/lib/repoStats';
import { formatBytes } from '@/lib/tools/carFormat';
import { toolHref } from '@/lib/tools/catalog';
import type { IdentityBundle } from '@/utils/atproto/identity';
import { getRepoUrl } from '@/utils/atproto/pdsClient';
import { encodeRepo } from '@/utils/atproto/urls';
import ExportStatus from './ExportStatus';
import {
  AppsOverTime,
  RecordShares,
  RecordsOverTime,
  fullDay,
  nf,
  percent,
  periodName,
  plural,
  type Focus,
} from './RepoCharts';
import { AltTextPanel, Footprint, MediaPanel, PostsPanel } from './RepoPanels';
import { useRepoExport, type ExportState } from './repoExport';

/** The size tile's view of the tab's download. */
function sizeReading(state: ExportState, href: string): RepoSizeState {
  switch (state.status) {
    case 'idle':
      return { status: 'idle' };
    case 'downloading':
      return { status: 'loading', bytes: state.received };
    case 'stopped':
      return { status: 'stopped', bytes: state.received };
    case 'error':
      return { status: 'error', message: state.message };
    default:
      return { status: 'ready', bytes: state.size, href };
  }
}

/**
 * The repo page's Stats tab: the at-a-glance tiles, then what the whole
 * export says, read in the browser. The export starts downloading as the tab
 * opens (repoExport.ts), and the Repo size tile counts it in as it arrives
 * instead of waiting for its own button.
 */
export default function RepoStatsTab({ identity }: { identity: IdentityBundle }) {
  // An inactive repo's PDS refuses the export, so it is never asked.
  const inactive = identity.repoStatus !== null;
  const { state, stop, restart } = useRepoExport(identity.did, identity.pds, !inactive);
  const href = getRepoUrl(identity.pds, identity.did);

  return (
    <div className="fx-tabpanel-tool fx-rs">
      <AccountStats did={identity.did} size={sizeReading(state, href)} />
      <section className="fx-rs-contents" aria-labelledby="fx-rs-title">
        <div className="fx-rs-head">
          <h2 id="fx-rs-title">Inside the repo</h2>
          <p>Read from the full export, in this browser. Nothing is uploaded.</p>
        </div>
        {inactive ? (
          <p className="fx-rs-note">
            This repo is {identity.repoStatus?.status ?? 'inactive'}, so its PDS won&rsquo;t send an export to read.
          </p>
        ) : state.status === 'ready' ? (
          <Contents key={identity.did} identity={identity} index={state.index} />
        ) : (
          <ExportStatus
            state={state}
            href={href}
            tooLarge="it is measured but not charted"
            onStop={stop}
            onRestart={restart}
          />
        )}
      </section>
    </div>
  );
}

function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="fx-rs-fig">
      <span className="fx-rs-fig-label">{label}</span>
      <span className="fx-rs-fig-value">{value}</span>
      {sub && <span className="fx-rs-fig-sub">{sub}</span>}
    </div>
  );
}

/**
 * Everything the export says, over the repository's whole life or one year
 * of it: the year picked at the top is counted afresh (lib/repoStats.ts) and
 * every figure and chart below follows it.
 */
function Contents({ identity, index }: { identity: IdentityBundle; index: RepoIndex }) {
  const [focus, setFocus] = useState<Focus>(null);
  const [year, setYear] = useState<number | null>(null);
  const years = useMemo(() => yearsOf(index), [index]);
  const summary = useMemo(() => summarize(index, { year }), [index, year]);
  const apps = appsOf(summary);
  const repo = encodeRepo(identity.did);
  const blobsHref = `/explore/${encodeRepo(identity.handle || identity.did)}?tab=blobs`;

  if (index.records === 0) {
    return <p className="fx-rs-note">The export holds no records.</p>;
  }

  const totals = summary.periods.map((_, i) => summary.collections.reduce((sum, c) => sum + c.counts[i], 0));
  let best = -1;
  totals.forEach((count, i) => {
    if (count > 0 && (best === -1 || count > totals[best])) best = i;
  });
  let oldest: number | null = null;
  for (const c of summary.collections) if (c.first !== null && (oldest === null || c.first < oldest)) oldest = c.first;
  const newApps = summary.footprint.newApps.reduce((sum, names) => sum + names.length, 0);
  const created = summary.created !== null ? fullDay.format(summary.created) : null;
  const early = summary.earlyIn[0];

  return (
    <>
      {years.length > 1 && (
        <div className="fx-rs-years">
          <Segmented
            ariaLabel="Count over"
            options={[
              { value: 'all', label: 'All years' },
              ...years.map((y) => ({ value: String(y), label: String(y) })),
            ]}
            value={year === null ? 'all' : String(year)}
            onChange={(value) => setYear(value === 'all' ? null : Number(value))}
          />
        </div>
      )}

      <div className="fx-rs-figs">
        <Figure
          label={year === null ? 'Records' : `Records in ${year}`}
          value={nf.format(summary.records)}
          sub={`in ${plural(summary.collections.length, 'collection')}`}
        />
        <Figure
          label="Record data"
          value={formatBytes(summary.recordBytes)}
          sub={`${percent(summary.recordBytes / summary.exportBytes)} of the ${formatBytes(summary.exportBytes)} export`}
        />
        <Figure
          label={`Busiest ${summary.period}`}
          value={best >= 0 ? periodName(summary.periods[best], summary.period) : '—'}
          sub={best >= 0 ? plural(totals[best], 'record') : undefined}
        />
        {year === null ? (
          <Figure
            label="Oldest record"
            value={oldest !== null ? fullDay.format(oldest) : '—'}
            sub={created ? `account created ${created}` : 'still in the repo'}
          />
        ) : (
          <Figure
            label="Apps used"
            value={nf.format(apps.length)}
            sub={newApps > 0 ? `${nf.format(newApps)} for the first time` : 'none for the first time'}
          />
        )}
      </div>

      {focus && (
        <div className="fx-rs-focus">
          <span>
            <span className="fx-rs-key" aria-hidden /> Highlighting <strong>{focus.key}</strong>
          </span>
          <button type="button" className="fx-btn fx-btn-sm" onClick={() => setFocus(null)}>
            Clear
          </button>
        </div>
      )}

      {summary.periods.length > 0 && (
        <>
          <RecordsOverTime summary={summary} focus={focus} />
          <Footprint summary={summary} />
          <AppsOverTime summary={summary} apps={apps} focus={focus} onFocus={setFocus} />
        </>
      )}
      <RecordShares summary={summary} apps={apps} repo={repo} focus={focus} onFocus={setFocus} />
      <MediaPanel summary={summary} blobsHref={blobsHref} />
      <PostsPanel summary={summary} />
      <AltTextPanel summary={summary} />

      <div className="fx-rs-foot">
        {year !== null && (
          <p>
            Counting the records written in {year}. Records with no date, or dated outside the account&rsquo;s life,
            belong to no year, so they are only in All years.
          </p>
        )}
        {summary.early > 0 && early && (
          <p>
            {plural(summary.early, 'record')} {summary.early === 1 ? 'is' : 'are'} dated before this account was
            created{created ? ` on ${created}` : ''},{' '}
            {early.count === summary.early ? 'all' : early.count * 2 > summary.early ? 'most' : 'many'} of them in{' '}
            <code>{early.nsid}</code>: copied in from elsewhere with their original dates, so the timelines leave them
            out.
          </p>
        )}
        {summary.late > 0 && (
          <p>
            {plural(summary.late, 'record')} {summary.late === 1 ? 'is' : 'are'} dated in the future, so the timelines
            leave {summary.late === 1 ? 'it' : 'them'} out.
          </p>
        )}
        {summary.undated > 0 && (
          <p>
            {plural(summary.undated, 'record')} {summary.undated === 1 ? 'carries' : 'carry'} no date this page can read
            (a key that isn&rsquo;t a timestamp, and no <code>createdAt</code>), so the timelines leave{' '}
            {summary.undated === 1 ? 'it' : 'them'} out.
          </p>
        )}
        <p>
          An export holds only the records that still exist: deleted posts and undone likes leave nothing behind, so
          the timelines show when the remaining records were written.{' '}
          <Link href={`${toolHref('car')}?actor=${encodeURIComponent(identity.did)}`} prefetch={false}>
            Inspect the export record by record
          </Link>
        </p>
      </div>
    </>
  );
}
