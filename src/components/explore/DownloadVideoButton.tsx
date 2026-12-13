'use client';

import { Check, Download, ExternalLink, LoaderCircle } from 'lucide-react';
import type { IdentityBundle } from '@/utils/atproto/identity';
import { extensionFor, videoFileStem, videoFileUrl, type PostVideo } from '@/utils/postVideo';
import { downloadFraction, useFileDownload } from '@/components/tools/useFileDownload';

/**
 * The record page's "Video" chip, on a post that holds a video: saves the
 * stored MP4 from the author's PDS under a name that says whose post it is.
 * The video downloader (/tools/video) has the other formats, and the copy
 * row links there.
 *
 * Where the PDS will not let the page read the file, the chip becomes a
 * link to it, to open and save from the browser's own player.
 */
export default function DownloadVideoButton({
  identity,
  rkey,
  video,
}: {
  identity: IdentityBundle;
  rkey: string;
  video: PostVideo;
}) {
  const { state, start } = useFileDownload();
  const url = videoFileUrl(identity.pds, identity.did, video.cid);
  const fileName = `${videoFileStem(identity.handle || identity.did, rkey)}.${extensionFor(video.mimeType, 'mp4')}`;
  const fraction = downloadFraction(state);

  if (state.status === 'blocked') {
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer noopener nofollow"
        className="fn-rec-btn"
        title="This PDS won’t let the page save the video. Open it and save from there."
      >
        <ExternalLink size={14} aria-hidden /> Open video
      </a>
    );
  }

  return (
    <button
      type="button"
      className="fn-rec-btn"
      onClick={() => start(url, fileName, video.size)}
      aria-busy={state.status === 'loading' || undefined}
      title={state.status === 'error' ? state.message : 'Save this post’s video as a file'}
    >
      {state.status === 'loading' ? (
        <LoaderCircle size={14} aria-hidden className="fn-tool-spin" />
      ) : state.status === 'done' ? (
        <Check size={14} aria-hidden />
      ) : (
        <Download size={14} aria-hidden />
      )}
      {state.status === 'loading'
        ? fraction !== null
          ? `${Math.round(fraction * 100)}%`
          : 'Saving'
        : state.status === 'done'
          ? 'Saved'
          : state.status === 'error'
            ? 'Try again'
            : 'Video'}
    </button>
  );
}
