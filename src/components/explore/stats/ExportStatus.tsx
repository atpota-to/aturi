'use client';

import { Download, LoaderCircle } from 'lucide-react';
import { MAX_ARCHIVE_BYTES, formatBytes } from '@/lib/tools/carFormat';
import { plural } from './RepoCharts';
import type { ExportState } from './repoExport';

const nf = new Intl.NumberFormat();

/**
 * What the Stats and Blobs tabs show until the export is read
 * (repoExport.ts): the download and the reading as they go, with a Stop,
 * and what to do when it stopped, failed, or was too large to read.
 * `tooLarge` ends the sentence that says so, in the tab's own terms.
 */
export default function ExportStatus({
  state,
  href,
  tooLarge,
  onStop,
  onRestart,
}: {
  state: Exclude<ExportState, { status: 'ready' }>;
  /** The export's own address, to save it instead. */
  href: string;
  tooLarge: string;
  onStop: () => void;
  onRestart: () => void;
}) {
  switch (state.status) {
    case 'too-large':
      return (
        <div className="fx-rs-note">
          <p>
            This export is {formatBytes(state.size)}, more than the {formatBytes(MAX_ARCHIVE_BYTES)} this page can hold
            in memory to read, so {tooLarge}.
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
      title = 'Reading records';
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
