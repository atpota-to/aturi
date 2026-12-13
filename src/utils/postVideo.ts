/**
 * The video downloader's logic: finding the video in a Bluesky post and
 * naming the files it can be saved as.
 *
 * A video post keeps its video as a blob, `app.bsky.embed.video#video`, on
 * the author's PDS, where `com.atproto.sync.getBlob` serves it as the MP4
 * that was stored. Bluesky also serves each video as an HLS stream from its
 * video CDN, in a few qualities, and a thumbnail beside it. Captions, when
 * the author added any, are WebVTT blobs on the same PDS.
 *
 * So the formats offered are the ones the browser can save as they are: the
 * stored MP4, each caption track, and the thumbnail. A chosen quality as an
 * MP4 would mean joining the stream's segments into one file, which needs a
 * muxer this repo does not carry (AGENTS.md: no new dependencies); the
 * stream's address is offered instead, for a player or ffmpeg.
 *
 * A post holds its video in one of two places: as its own embed, or as the
 * media half of a quote (`recordWithMedia`). A post that quotes a video post
 * holds none itself; `quotedPostUri` names that post, for the page to read.
 *
 * Everything here is pure. The page (VideoDownloader.tsx), the explorer's
 * button and the browser extension's popup (extension/lib/pageVideo.ts)
 * fetch the records and the bytes. It lives in src/utils so the extension
 * can reach it through its `@aturi` alias.
 */

import { getBlobUrl } from './recordImages';
/** The collection a quoted post must be in (src/lib/tools/post.ts names it too). */
const POST_COLLECTION = 'app.bsky.feed.post';

export const VIDEO_EMBED = 'app.bsky.embed.video';

/**
 * Bluesky's video CDN. It serves a video's stream and thumbnail under the
 * author's DID and the blob's CID, whatever PDS the author is on.
 */
export const BSKY_VIDEO_CDN = 'https://video.bsky.app';

export type VideoCaption = { lang: string; cid: string; mimeType: string };

export type PostVideo = {
  /** The CID of the video blob. */
  cid: string;
  mimeType: string;
  /** Bytes, as the record declares them. */
  size: number | null;
  alt: string;
  aspectRatio: { width: number; height: number } | null;
  captions: VideoCaption[];
};

function typeName(value: unknown): string | null {
  const type = (value as { $type?: unknown } | null)?.$type;
  return typeof type === 'string' ? type : null;
}

/** A blob's CID, from the current shape (`ref.$link`) or the legacy one (`cid`). */
function blobCid(blob: unknown): string | null {
  if (!blob || typeof blob !== 'object') return null;
  const obj = blob as { ref?: { $link?: unknown }; cid?: unknown };
  const link = obj.ref?.$link;
  if (typeof link === 'string' && link) return link;
  return typeof obj.cid === 'string' && obj.cid ? obj.cid : null;
}

function readVideoEmbed(embed: unknown): PostVideo | null {
  if (typeName(embed) !== VIDEO_EMBED) return null;
  const media = embed as {
    video?: { mimeType?: unknown; size?: unknown };
    alt?: unknown;
    aspectRatio?: { width?: unknown; height?: unknown };
    captions?: unknown;
  };
  const cid = blobCid(media.video);
  if (!cid) return null;
  const width = Number(media.aspectRatio?.width);
  const height = Number(media.aspectRatio?.height);
  const captions = Array.isArray(media.captions)
    ? media.captions.flatMap((entry) => {
        const caption = entry as { lang?: unknown; file?: { mimeType?: unknown } } | null;
        const captionCid = blobCid(caption?.file);
        if (!captionCid) return [];
        return [
          {
            lang: typeof caption?.lang === 'string' && caption.lang ? caption.lang : 'und',
            cid: captionCid,
            mimeType: typeof caption?.file?.mimeType === 'string' ? caption.file.mimeType : 'text/vtt',
          },
        ];
      })
    : [];
  return {
    cid,
    mimeType: typeof media.video?.mimeType === 'string' && media.video.mimeType ? media.video.mimeType : 'video/mp4',
    size: typeof media.video?.size === 'number' && media.video.size > 0 ? media.video.size : null,
    alt: typeof media.alt === 'string' ? media.alt.trim() : '',
    aspectRatio: width > 0 && height > 0 ? { width, height } : null,
    captions,
  };
}

/** The video a post record holds itself: its own embed, or a quote's media. Null when it has none. */
export function videoOfPost(record: Record<string, unknown> | null | undefined): PostVideo | null {
  const embed = record?.embed;
  if (typeName(embed) === 'app.bsky.embed.recordWithMedia') {
    return readVideoEmbed((embed as { media?: unknown }).media);
  }
  return readVideoEmbed(embed);
}

/** The post a record quotes, when it quotes a post. Null otherwise. */
export function quotedPostUri(record: Record<string, unknown> | null | undefined): string | null {
  const embed = record?.embed;
  const type = typeName(embed);
  let ref: unknown = null;
  if (type === 'app.bsky.embed.record') ref = (embed as { record?: unknown }).record;
  if (type === 'app.bsky.embed.recordWithMedia') ref = (embed as { record?: { record?: unknown } }).record?.record;
  const uri = (ref as { uri?: unknown } | null)?.uri;
  if (typeof uri !== 'string' || !uri.startsWith('at://')) return null;
  return uri.split('/')[3] === POST_COLLECTION ? uri : null;
}

/** The stored file, straight from the author's PDS. */
export function videoFileUrl(pds: string, did: string, cid: string): string {
  return getBlobUrl(pds, did, cid);
}

function cdnBase(did: string, cid: string): string {
  return `${BSKY_VIDEO_CDN}/watch/${encodeURIComponent(did)}/${encodeURIComponent(cid)}`;
}

/** The HLS stream's master playlist, with every quality Bluesky made. */
export function videoPlaylistUrl(did: string, cid: string): string {
  return `${cdnBase(did, cid)}/playlist.m3u8`;
}

export function videoThumbnailUrl(did: string, cid: string): string {
  return `${cdnBase(did, cid)}/thumbnail.jpg`;
}

/**
 * The command that saves the stream as one MP4, for whoever has ffmpeg.
 * ffmpeg picks the highest quality in the playlist and copies it without
 * re-encoding.
 */
export function ffmpegCommand(playlistUrl: string, fileName: string): string {
  return `ffmpeg -i "${playlistUrl}" -c copy "${fileName}"`;
}

const EXTENSIONS: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/mpeg': 'mpeg',
  'text/vtt': 'vtt',
  'image/jpeg': 'jpg',
};

/** A file extension for a MIME type, falling back to `fallback`. */
export function extensionFor(mimeType: string, fallback: string): string {
  return EXTENSIONS[mimeType.split(';')[0].trim().toLowerCase()] ?? fallback;
}

/**
 * The start of every file name for one post: the author's handle (or DID)
 * and the post's record key, kept to characters every file system accepts.
 */
function fileSafe(part: string): string {
  return part
    .replace(/^@/, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
}

export function videoFileStem(author: string, rkey: string): string {
  return [fileSafe(author), fileSafe(rkey)].filter(Boolean).join('-') || 'video';
}

export type VideoFile = {
  /** A stable key for the list. */
  id: string;
  /** What the button says. */
  label: string;
  /** A short note beside it: size, language, where it comes from. */
  note: string;
  url: string;
  fileName: string;
  mimeType: string;
};

/** Bytes as a short size, in the units a file browser shows. */
export function formatBytes(bytes: number | null): string {
  if (bytes === null) return '';
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(0)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/**
 * Every file one video can be saved as, in the order the page lists them:
 * the stored video first, then each caption track, then the thumbnail.
 */
export function videoFiles(
  video: PostVideo,
  where: { pds: string; did: string; author: string; rkey: string },
): VideoFile[] {
  const stem = videoFileStem(where.author, where.rkey);
  const files: VideoFile[] = [
    {
      id: 'video',
      label: `Video (${extensionFor(video.mimeType, 'mp4').toUpperCase()})`,
      note: formatBytes(video.size),
      url: videoFileUrl(where.pds, where.did, video.cid),
      fileName: `${stem}.${extensionFor(video.mimeType, 'mp4')}`,
      mimeType: video.mimeType,
    },
  ];
  for (const [index, caption] of video.captions.entries()) {
    files.push({
      id: `caption-${index}`,
      label: 'Captions (VTT)',
      note: caption.lang,
      url: videoFileUrl(where.pds, where.did, caption.cid),
      fileName: `${stem}.${fileSafe(caption.lang) || 'und'}.${extensionFor(caption.mimeType, 'vtt')}`,
      mimeType: caption.mimeType,
    });
  }
  files.push({
    id: 'thumbnail',
    label: 'Thumbnail (JPG)',
    note: 'From Bluesky',
    url: videoThumbnailUrl(where.did, video.cid),
    fileName: `${stem}.jpg`,
    mimeType: 'image/jpeg',
  });
  return files;
}
