import { useEffect, useRef, useState } from 'react';
import { Check, Download, ExternalLink, Film } from 'lucide-react';
import { fetchFile, saveBlob } from '@aturi/fileDownload';
import type { PageVideo } from '../../lib/pageVideo';
import { IS_SAFARI } from '../../lib/platform';
import { closePopupSoon } from './actions';

type State =
  | { kind: 'idle' }
  | { kind: 'loading'; percent: number | null }
  | { kind: 'saved' }
  | { kind: 'failed' };

const SAVED_MS = 2000;

/**
 * Download video, for a post with a video (or a quote of one). The popup may
 * read any host, so it fetches the MP4 from the author's PDS and saves it
 * under the author's handle and the post's key. Safari's popup has no
 * download of its own to hand a file to, so there, and wherever the save
 * fails, the button opens the file instead, to save from the browser's
 * player. More formats opens aturi.to's downloader on the same post, for the
 * captions, thumbnail and stream.
 */
export function VideoRow({ video }: { video: PageVideo }) {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const abort = useRef<AbortController | null>(null);
  const savedTimer = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      abort.current?.abort();
      window.clearTimeout(savedTimer.current);
    },
    [],
  );

  async function download() {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setState({ kind: 'loading', percent: null });
    try {
      const blob = await fetchFile(video.url, {
        signal: controller.signal,
        expected: video.bytes,
        onProgress: (received, total) =>
          setState({
            kind: 'loading',
            percent: total ? Math.min(100, Math.round((received / total) * 100)) : null,
          }),
      });
      saveBlob(blob, video.fileName);
      setState({ kind: 'saved' });
      savedTimer.current = window.setTimeout(() => setState({ kind: 'idle' }), SAVED_MS);
    } catch {
      if (controller.signal.aborted) return;
      setState({ kind: 'failed' });
    }
  }

  const label = video.fromQuote ? 'Download quoted video' : 'Download video';
  const opensInstead = IS_SAFARI || state.kind === 'failed';

  return (
    <>
      <div className="popup-page-actions popup-video-actions">
        {opensInstead ? (
          <a
            className="popup-page-btn popup-video-btn"
            href={video.url}
            target="_blank"
            rel="noreferrer"
            title="Open the video to save it from there"
            onClick={closePopupSoon}
          >
            <Film size={14} aria-hidden />
            <span>{video.fromQuote ? 'Open quoted video' : 'Open video'}</span>
            <ExternalLink size={12} aria-hidden />
          </a>
        ) : (
          <button
            type="button"
            className={`popup-page-btn popup-video-btn${state.kind === 'saved' ? ' is-copied' : ''}`}
            disabled={state.kind === 'loading'}
            title={`Save ${video.fileName}`}
            onClick={() => void download()}
          >
            {state.kind === 'saved' ? <Check size={14} aria-hidden /> : <Download size={14} aria-hidden />}
            <span>
              {state.kind === 'loading'
                ? state.percent === null
                  ? 'Downloading…'
                  : `Downloading ${state.percent}%`
                : state.kind === 'saved'
                  ? 'Saved'
                  : label}
            </span>
            {state.kind === 'idle' && video.size && <span className="popup-video-size">{video.size}</span>}
          </button>
        )}
        <a
          className="popup-page-btn popup-video-more"
          href={video.toolUrl}
          target="_blank"
          rel="noreferrer"
          title="Captions, thumbnail and stream link, on aturi.to"
          onClick={closePopupSoon}
        >
          <span>More formats</span>
          <ExternalLink size={12} aria-hidden />
        </a>
      </div>
      {state.kind === 'failed' && (
        <p className="popup-video-note">Couldn’t save it here. Open it and save from there.</p>
      )}
      <div className="sr-only" aria-live="polite">
        {state.kind === 'saved' ? 'Video saved' : state.kind === 'failed' ? 'The video could not be saved' : ''}
      </div>
    </>
  );
}
