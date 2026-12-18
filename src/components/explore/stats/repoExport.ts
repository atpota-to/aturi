'use client';

/**
 * The Stats and Blobs tabs' download of a repository's whole export
 * (com.atproto.sync.getRepo), and what is kept of it.
 *
 * Opening either tab starts the download; leaving it stops one still
 * running, so a visitor who glances at the tab and moves on doesn't keep
 * pulling megabytes. Moving from one of the two tabs to the other keeps it
 * going: the stop waits a moment to see whether anything still wants it.
 * The file is read in the browser as the CAR inspector reads it
 * (lib/tools/carRepo.ts), indexed (lib/repoStats.ts), and then let go: only
 * the index is kept, by DID, for the life of the page, so coming back to
 * either tab or to the account shows it again without another download.
 *
 * Alongside, the account's creation date is asked of the PLC directory (one
 * request the account card makes anyway, and shares), so the timeline can
 * tell records written here from records copied in with older dates.
 *
 * The PDS doesn't say how large an export is until it ends. Past the size
 * the inspector will open (MAX_ARCHIVE_BYTES) the bytes stop being kept but
 * keep being counted, so a very large repository is still measured, just not
 * charted.
 *
 * The state lives outside React, one entry per DID, read through
 * `useSyncExternalStore`: the download outlives the render that started it,
 * and nothing has to be reset from inside an effect.
 */

import { useEffect, useSyncExternalStore } from 'react';
import { getRepoUrl } from '@/utils/atproto/pdsClient';
import { MAX_ARCHIVE_BYTES } from '@/lib/tools/carFormat';
import { openArchive } from '@/lib/tools/carRepo';
import { indexArchive, type RepoIndex } from '@/lib/repoStats';
import { getPlcAuditLog, plcCreatedAt } from '@/utils/atproto/plc';

export type ExportState =
  | { status: 'idle' }
  | { status: 'downloading'; received: number }
  /**
   * The file is in; reading it. `step` is which pass: the file's blocks
   * (`done` of `total` bytes), the tree (`done` records listed), or the
   * records themselves (`done` of `total` read).
   */
  | { status: 'reading'; size: number; step: 'blocks' | 'tree' | 'records'; done: number; total: number }
  | { status: 'ready'; size: number; index: RepoIndex }
  /** Measured, but past what can be held in the page to read. */
  | { status: 'too-large'; size: number }
  | { status: 'stopped'; received: number }
  | { status: 'error'; message: string };

type Entry = {
  state: ExportState;
  controller: AbortController | null;
  listeners: Set<() => void>;
  /** Tabs open that want the download. */
  wanted: number;
};

const IDLE: ExportState = { status: 'idle' };
/** How long a download outlives the tab that wanted it (see useRepoExport). */
const LEAVE_GRACE_MS = 3000;
const entries = new Map<string, Entry>();

function entryFor(did: string): Entry {
  let entry = entries.get(did);
  if (!entry) {
    entry = { state: IDLE, controller: null, listeners: new Set(), wanted: 0 };
    entries.set(did, entry);
  }
  return entry;
}

function publish(entry: Entry, state: ExportState) {
  entry.state = state;
  for (const listener of entry.listeners) listener();
}

/** How many bytes are in so far, whatever the step. */
function received(state: ExportState): number {
  if (state.status === 'downloading' || state.status === 'stopped') return state.received;
  if (state.status === 'reading' || state.status === 'ready' || state.status === 'too-large') return state.size;
  return 0;
}

/**
 * Stream the export, counting as it comes. Returns the bytes, or null with
 * the full count when the export ran past what is kept.
 */
async function download(
  pds: string,
  did: string,
  signal: AbortSignal,
  onProgress: (received: number) => void,
): Promise<{ bytes: Uint8Array | null; size: number }> {
  let res: Response;
  try {
    res = await fetch(getRepoUrl(pds, did), { signal });
  } catch (err) {
    if (signal.aborted) throw err;
    throw new Error('The PDS could not be reached.');
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
    const reason = body?.message || body?.error;
    throw new Error(`The PDS would not send the export${reason ? `: ${reason}` : ''} (HTTP ${res.status}).`);
  }
  if (!res.body) {
    const whole = new Uint8Array(await res.arrayBuffer());
    return { bytes: whole.length > MAX_ARCHIVE_BYTES ? null : whole, size: whole.length };
  }

  const reader = res.body.getReader();
  let chunks: Uint8Array[] | null = [];
  let total = 0;
  let reported = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (chunks) {
      chunks.push(value);
      // Past the cap, drop what is held and only count from here on.
      if (total > MAX_ARCHIVE_BYTES) chunks = null;
    }
    // Often enough to read as live, not so often that every chunk is a render.
    const now = performance.now();
    if (now - reported > 120) {
      reported = now;
      onProgress(total);
    }
  }
  if (!chunks) return { bytes: null, size: total };
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return { bytes, size: total };
}

/** When a did:plc was created; null for a did:web, or when the directory can't say. */
async function accountCreated(did: string): Promise<number | null> {
  if (!did.startsWith('did:plc:')) return null;
  try {
    return plcCreatedAt(await getPlcAuditLog(did))?.getTime() ?? null;
  } catch {
    return null;
  }
}

async function run(entry: Entry, pds: string, did: string, signal: AbortSignal) {
  // The readers only look for a stop between slices, so a stopped run can
  // still report once more; that report must not undo the stop.
  const say = (state: ExportState) => {
    if (!signal.aborted) publish(entry, state);
  };
  const created = accountCreated(did);
  try {
    say({ status: 'downloading', received: 0 });
    const { bytes, size } = await download(pds, did, signal, (count) =>
      say({ status: 'downloading', received: count }),
    );
    if (!bytes) {
      say({ status: 'too-large', size });
      return;
    }
    say({ status: 'reading', size, step: 'blocks', done: 0, total: size });
    const archive = await openArchive(bytes, {
      signal,
      onProgress: (progress) =>
        say(
          progress.phase === 'blocks'
            ? { status: 'reading', size, step: 'blocks', done: progress.done, total: progress.total }
            : { status: 'reading', size, step: 'tree', done: progress.records, total: 0 },
        ),
    });
    const index = await indexArchive(archive, {
      signal,
      created: await created,
      onProgress: (done, total) => say({ status: 'reading', size, step: 'records', done, total }),
    });
    say({ status: 'ready', size, index });
  } catch (err) {
    say({ status: 'error', message: err instanceof Error ? err.message : String(err) });
  } finally {
    if (entry.controller?.signal === signal) entry.controller = null;
  }
}

function start(did: string, pds: string) {
  const entry = entryFor(did);
  if (entry.controller) return;
  const controller = new AbortController();
  entry.controller = controller;
  void run(entry, pds, did, controller.signal);
}

/**
 * Stop a running download. The visitor's Stop leaves it stopped until they
 * start it again; leaving the tab forgets it, so coming back starts afresh.
 */
function stop(did: string, why: 'stop' | 'leave') {
  const entry = entries.get(did);
  if (!entry?.controller) return;
  entry.controller.abort();
  entry.controller = null;
  publish(entry, why === 'stop' ? { status: 'stopped', received: received(entry.state) } : IDLE);
}

function subscribe(did: string, listener: () => void): () => void {
  const entry = entryFor(did);
  entry.listeners.add(listener);
  return () => entry.listeners.delete(listener);
}

/**
 * The export of one account, downloaded while the calling component is
 * mounted. `enabled` false (an inactive repo, whose PDS refuses the export)
 * never starts it.
 */
export function useRepoExport(did: string, pds: string, enabled: boolean) {
  const state = useSyncExternalStore(
    (listener) => subscribe(did, listener),
    () => entries.get(did)?.state ?? IDLE,
    () => IDLE,
  );

  useEffect(() => {
    if (!enabled) return;
    const entry = entryFor(did);
    entry.wanted++;
    if (entry.state.status === 'idle') start(did, pds);
    return () => {
      entry.wanted--;
      // Each tab is its own lazily loaded chunk, so the one being moved to
      // can mount a while after this one goes: give it that while to say it
      // still wants the download before it is stopped.
      setTimeout(() => {
        if (entry.wanted === 0) stop(did, 'leave');
      }, LEAVE_GRACE_MS);
    };
  }, [did, pds, enabled]);

  return {
    state,
    stop: () => stop(did, 'stop'),
    /** Start again after a stop or a failure. */
    restart: () => start(did, pds),
  };
}
