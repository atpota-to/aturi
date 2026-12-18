'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Download, LoaderCircle } from 'lucide-react';
import AccountStats, { type RepoSizeState } from '@/components/account/AccountStats';
import { appsOf, type RepoSummary } from '@/lib/repoStats';
import { MAX_ARCHIVE_BYTES, formatBytes } from '@/lib/tools/carFormat';
import { toolHref } from '@/lib/tools/catalog';
import type { IdentityBundle } from '@/utils/atproto/identity';
import { getRepoUrl } from '@/utils/atproto/pdsClient';
import { encodeRepo } from '@/utils/atproto/urls';
import { AppsOverTime, RecordShares, RecordsOverTime, percent, periodName, plural, type Focus } from './RepoCharts';
import { useRepoExport, type ExportState } from './repoExport';

const nf = new Intl.NumberFormat();
const fullDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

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
        ) : (
          <ExportBody key={identity.did} identity={identity} state={state} href={href} onStop={stop} onRestart={restart} />
        )}
      </section>
    </div>
  );
}

function ExportBody({
  identity,
  state,
  href,
  onStop,
  onRestart,
}: {
  identity: IdentityBundle;
  state: ExportState;
  href: string;
  onStop: () => void;
  onRestart: () => void;
}) {
  switch (state.status) {
    case 'ready':
      return <Contents identity={identity} summary={state.summary} />;
    case 'too-large':
      return (
        <div className="fx-rs-note">
          <p>
            This export is {formatBytes(state.size)}, more than the {formatBytes(MAX_ARCHIVE_BYTES)} this page can hold
            in memory to read, so it is measured but not charted.
          </p>
          <a href={href} className="fx-btn fx-btn-sm" download>
            <Download size={14} aria-hidden /> Save the .car file
          </a>
        </div>
      );
    case 'stopped':
      return (
        <div className="fx-rs-note">
          <p>Stopped at {formatBytes(state.received)}.</p>
          <button type="button" className="fx-btn fx-btn-sm" onClick={onRestart}>
            Download again
          </button>
        </div>
      );
    case 'error':
      return (
        <div className="fx-rs-note" role="alert">
          <p>The export couldn&rsquo;t be read. {state.message}</p>
          <button type="button" className="fx-btn fx-btn-sm" onClick={onRestart}>
            Try again
          </button>
        </div>
      );
    default:
      return <Progress state={state} onStop={onStop} />;
  }
}

/** The line shown while the export is on its way in, with its Stop. */
function Progress({ state, onStop }: { state: ExportState; onStop: () => void }) {
  let title = 'Downloading the repo';
  let text = 'Asking the PDS for the export.';
  let fraction: number | null = null;
  if (state.status === 'downloading') {
    text = `${formatBytes(state.received)} so far. The PDS doesn’t say how large it is until it’s done.`;
  } else if (state.status === 'reading') {
    if (state.step === 'blocks') {
      title = 'Reading the export';
      text = `${formatBytes(state.done)} of ${formatBytes(state.total)} read.`;
      fraction = state.total > 0 ? state.done / state.total : 0;
    } else if (state.step === 'tree') {
      title = 'Listing records';
      text = `${plural(state.done, 'record')} so far.`;
    } else {
      title = 'Counting records';
      text = `${nf.format(state.done)} of ${nf.format(state.total)}.`;
      fraction = state.total > 0 ? state.done / state.total : 0;
    }
  }
  return (
    <div className="fx-rs-progress">
      <div className="fx-rs-progress-head">
        <LoaderCircle size={18} aria-hidden className="fn-tool-spin" />
        <div role="status">
          <strong>{title}</strong>
          <p>{text}</p>
        </div>
        <button type="button" className="fx-btn fx-btn-sm" onClick={onStop}>
          Stop
        </button>
      </div>
      {fraction !== null && (
        <div className="fn-tool-progress" aria-hidden>
          <span style={{ width: `${Math.round(fraction * 100)}%` }} />
        </div>
      )}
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

function Contents({ identity, summary }: { identity: IdentityBundle; summary: RepoSummary }) {
  const [focus, setFocus] = useState<Focus>(null);
  const apps = appsOf(summary);
  const repo = encodeRepo(identity.did);

  if (summary.records === 0) {
    return <p className="fx-rs-note">The export holds no records.</p>;
  }

  const totals = summary.periods.map((_, i) => summary.collections.reduce((sum, c) => sum + c.counts[i], 0));
  let best = -1;
  totals.forEach((count, i) => {
    if (count > 0 && (best === -1 || count > totals[best])) best = i;
  });
  let oldest: number | null = null;
  for (const c of summary.collections) if (c.first !== null && (oldest === null || c.first < oldest)) oldest = c.first;

  return (
    <>
      <div className="fx-rs-figs">
        <Figure
          label="Records"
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
        <Figure
          label="Oldest record"
          value={oldest !== null ? fullDay.format(oldest) : '—'}
          sub="still in the repo"
        />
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
          <AppsOverTime summary={summary} apps={apps} focus={focus} onFocus={setFocus} />
        </>
      )}
      <RecordShares summary={summary} apps={apps} repo={repo} focus={focus} onFocus={setFocus} />

      <div className="fx-rs-foot">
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
