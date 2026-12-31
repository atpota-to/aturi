/**
 * The video in a post the popup has open, for its Download video button.
 *
 * The finding and naming are the web app's (`src/utils/postVideo.ts`, shared
 * with aturi.to's video downloader): a post holds its video as its own embed
 * or as the media half of a quote, and a post that quotes a video post holds
 * none itself, so the quoted post is read too. This module adds only what the
 * popup needs on top: one file to save, and the link to the full downloader
 * on aturi.to for the captions, thumbnail and stream.
 */

import {
  extensionFor,
  formatBytes,
  quotedPostUri,
  videoFileStem,
  videoFileUrl,
  videoOfPost,
} from '@aturi/postVideo';
import { ATURI_BASE } from './aturiUrl';

export const POST_COLLECTION = 'app.bsky.feed.post';

/** A post as the popup has read it. */
export type ReadPost = {
  atUri: string;
  value: Record<string, unknown>;
  did: string;
  pds: string;
  /** The handle, or the DID when the handle is not known. */
  author: string;
  rkey: string;
};

export type PageVideo = {
  /** The stored file on the author's PDS. */
  url: string;
  fileName: string;
  /** The size the record declares, e.g. "4.2 MB"; empty when it declares none. */
  size: string;
  /** Bytes, for progress when the PDS sends no length. */
  bytes: number | null;
  /** The video is the quoted post's, not this post's. */
  fromQuote: boolean;
  /** aturi.to's downloader for the post that holds the video. */
  toolUrl: string;
};

/** aturi.to's video downloader, opened on one post. */
export function videoToolUrl(atUri: string): string {
  return `${ATURI_BASE}/tools/video?post=${encodeURIComponent(atUri)}`;
}

function fromPost(post: ReadPost, fromQuote: boolean): PageVideo | null {
  const video = videoOfPost(post.value);
  if (!video) return null;
  return {
    url: videoFileUrl(post.pds, post.did, video.cid),
    fileName: `${videoFileStem(post.author, post.rkey)}.${extensionFor(video.mimeType, 'mp4')}`,
    size: formatBytes(video.size),
    bytes: video.size,
    fromQuote,
    toolUrl: videoToolUrl(post.atUri),
  };
}

/**
 * The video a post shows: its own, or else the quoted post's. `readQuoted`
 * reads the quoted post; a quote it cannot read counts as no video.
 */
export async function findPageVideo(
  post: ReadPost,
  readQuoted: (atUri: string) => Promise<ReadPost | null>,
): Promise<PageVideo | null> {
  const own = fromPost(post, false);
  if (own) return own;
  const quoted = quotedPostUri(post.value);
  if (!quoted) return null;
  try {
    const read = await readQuoted(quoted);
    return read ? fromPost(read, true) : null;
  } catch {
    return null;
  }
}
