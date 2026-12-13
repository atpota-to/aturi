'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { FileFetchBlocked, fetchFile, saveBlob } from '@/lib/tools/fileDownload';

export type FileDownloadState =
  | { status: 'idle' }
  | { status: 'loading'; received: number; total: number | null }
  | { status: 'done' }
  /** The host would not let the page read the file; the page offers its address instead. */
  | { status: 'blocked' }
  | { status: 'error'; message: string };

/**
 * One file's download, for a button: fetch it with its progress, then save
 * it under the name given. A second press while it runs is ignored, and
 * leaving the page stops it.
 */
export function useFileDownload() {
  const [state, setState] = useState<FileDownloadState>({ status: 'idle' });
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const start = useCallback(async (url: string, fileName: string, expected?: number | null) => {
    if (controller.current) return;
    const next = new AbortController();
    controller.current = next;
    setState({ status: 'loading', received: 0, total: expected ?? null });
    try {
      const blob = await fetchFile(url, {
        signal: next.signal,
        expected,
        onProgress: (received, total) => setState({ status: 'loading', received, total }),
      });
      saveBlob(blob, fileName);
      setState({ status: 'done' });
    } catch (err) {
      if (next.signal.aborted) return;
      setState(
        err instanceof FileFetchBlocked
          ? { status: 'blocked' }
          : { status: 'error', message: err instanceof Error ? err.message : 'The download failed.' },
      );
    } finally {
      if (controller.current === next) controller.current = null;
    }
  }, []);

  return { state, start };
}

/** How far a download has got, as a fraction, when its size is known. */
export function downloadFraction(state: FileDownloadState): number | null {
  if (state.status !== 'loading' || !state.total) return null;
  return Math.min(1, state.received / state.total);
}
