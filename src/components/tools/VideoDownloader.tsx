'use client';

import Link from 'next/link';
import { Check, Download, ExternalLink, Film, LoaderCircle, TriangleAlert } from 'lucide-react';
import { getRecord } from '@/utils/atproto/pdsClient';
import { getRecordByUri, resolveMiniDoc, type MiniDoc } from '@/utils/atproto/slingshot';
import { explorePathFromAtUri } from '@/utils/atproto/urls';
import { toolHref } from '@/lib/tools/catalog';
import { FinalError, accountNotFound } from '@/lib/tools/messages';
import { POST_COLLECTION, parsePostInput } from '@/lib/tools/post';
import {
  ffmpegCommand,
  quotedPostUri,
  videoFileStem,
  videoFiles,
  videoFileUrl,
  videoOfPost,
  videoPlaylistUrl,
  videoThumbnailUrl,
  type PostVideo,
  type VideoFile,
} from '@/lib/tools/video';
import {
  ToolCard,
  ToolCode,
  ToolError,
  ToolFact,
  ToolFacts,
  ToolForm,
  ToolIntro,
  ToolSection,
  ToolShell,
  ToolVerdict,
} from './ToolFrame';
import { downloadFraction, useFileDownload } from './useFileDownload';
import { useToolQuery, useToolRun } from './useToolQuery';

const SLUG = 'video';
const EXAMPLES = [{ label: 'A video post', value: 'https://bsky.app/profile/mmatt.net/post/3n4fy7n3twx2k' }];

/** A post, with the account it lives in. */
type ReadPost = {
  uri: string;
  rkey: string;
  identity: MiniDoc;
  record: Record<string, unknown>;
};

type VideoRun = {
  post: ReadPost;
  /** The post that holds the video: the one asked about, or the one it quotes. */
  holder: ReadPost | null;
  video: PostVideo | null;
  /** Set when the post quotes a post, whether or not that one has a video. */
  quotedUri: string | null;
};

/**
 * One post and its account. The record comes from Slingshot, or from the
 * account's own PDS when the cache misses; the PDS address is needed either
 * way, since the video is served from there.
 */
async function readPost(authority: string, rkey: string, signal: AbortSignal): Promise<ReadPost> {
  const identity = await resolveMiniDoc(authority, signal);
  if (signal.aborted) throw new Error('aborted');
  if (!identity) throw new FinalError(accountNotFound(authority));
  const uri = `at://${identity.did}/${POST_COLLECTION}/${rkey}`;
  let record = (await getRecordByUri(uri, signal))?.value ?? null;
  if (signal.aborted) throw new Error('aborted');
  if (!record) {
    try {
      record = (
        await getRecord(identity.pds.replace(/\/$/, ''), { repo: identity.did, collection: POST_COLLECTION, rkey })
      ).value as Record<string, unknown>;
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 400 || status === 404) {
        throw new FinalError('There is no post at this address. It may have been deleted.');
      }
      throw new Error('The post could not be read: its PDS did not answer.');
    }
  }
  return { uri, rkey, identity, record };
}

async function investigate(target: { authority: string; rkey: string }, signal: AbortSignal): Promise<VideoRun> {
  const post = await readPost(target.authority, target.rkey, signal);
  const own = videoOfPost(post.record);
  const quotedUri = quotedPostUri(post.record);
  if (own || !quotedUri) return { post, holder: own ? post : null, video: own, quotedUri };

  // The post holds no video itself but quotes one that may.
  const [, , authority, , rkey] = quotedUri.split('/');
  try {
    const quoted = await readPost(authority, rkey, signal);
    const video = videoOfPost(quoted.record);
    return { post, holder: video ? quoted : null, video, quotedUri };
  } catch (err) {
    if (signal.aborted) throw err;
    return { post, holder: null, video: null, quotedUri };
  }
}

function FileRow({ file, expected }: { file: VideoFile; expected: number | null }) {
  const { state, start } = useFileDownload();
  const fraction = downloadFraction(state);
  return (
    <li className="fn-tool-video-file">
      <div className="fn-tool-video-file-text">
        <strong>{file.label}</strong>
        {file.note && <span>{file.note}</span>}
      </div>
      {state.status === 'blocked' ? (
        <a href={file.url} target="_blank" rel="noreferrer noopener nofollow" className="fx-btn fx-btn-sm">
          <ExternalLink size={14} aria-hidden /> Open
        </a>
      ) : (
        <button
          type="button"
          className="fx-btn fx-btn-sm"
          onClick={() => start(file.url, file.fileName, expected)}
          data-wait={state.status === 'loading' || undefined}
          aria-busy={state.status === 'loading' || undefined}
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
              : 'Download'}
        </button>
      )}
      {state.status === 'blocked' && (
        <p className="fn-tool-video-file-note">This host won’t let the page save it. Open it and save from there.</p>
      )}
      {state.status === 'error' && <p className="fn-tool-video-file-note" data-error>{state.message}</p>}
      {fraction !== null && (
        <div className="fn-tool-progress" aria-hidden>
          <span style={{ width: `${Math.round(fraction * 100)}%` }} />
        </div>
      )}
    </li>
  );
}

/**
 * Saves the video from a Bluesky post: the stored MP4 from the author's
 * PDS, its captions and thumbnail, and the stream's address for a player or
 * ffmpeg. The logic is in src/lib/tools/video.ts; this fetches the post and
 * draws the files.
 */
export default function VideoDownloader() {
  const [{ post: raw }, setQuery] = useToolQuery(['post'] as const);
  const input = raw ? parsePostInput(raw) : null;
  const target = input?.ok ? input : null;

  const run = useToolRun<VideoRun>(target ? `${target.authority}/${target.rkey}` : null, ({ signal }) =>
    investigate(target as { authority: string; rkey: string }, signal),
  );

  const data = run.data;
  const holder = data?.holder ?? null;
  const video = data?.video ?? null;
  const author = holder ? holder.identity.handle || holder.identity.did : '';
  const files =
    holder && video
      ? videoFiles(video, { pds: holder.identity.pds, did: holder.identity.did, author, rkey: holder.rkey })
      : [];
  const playlist = holder && video ? videoPlaylistUrl(holder.identity.did, video.cid) : null;
  const fromQuote = Boolean(holder && data && holder.uri !== data.post.uri);
  const explorePath = holder ? explorePathFromAtUri(holder.uri) : null;

  return (
    <ToolShell
      slug={SLUG}
      share={raw ? `${toolHref(SLUG)}?post=${encodeURIComponent(raw)}` : undefined}
      form={
        <ToolForm
          value={raw}
          onSubmit={(value) => setQuery({ post: value })}
          label="Post link or at:// URI"
          placeholder="bsky.app/profile/…/post/… or at://…"
          submitLabel="Find video"
          busy={run.status === 'loading'}
          examples={EXAMPLES}
          icon={<Film size={17} />}
        />
      }
    >
      {input && !input.ok && <ToolError>{input.reason}</ToolError>}
      {run.status === 'error' && <ToolError onRetry={run.retryable ? run.rerun : undefined}>{run.error}</ToolError>}
      {run.status === 'loading' && (
        <ToolVerdict tone="info" title="Reading the post" icon={<LoaderCircle size={18} className="fn-tool-spin" />}>
          Fetching the post from its repository.
        </ToolVerdict>
      )}

      {run.status === 'done' && data && !video && (
        <ToolVerdict tone="warn" title="No video here" icon={<TriangleAlert size={18} />}>
          {data.quotedUri
            ? 'Neither this post nor the post it quotes has a video.'
            : 'This post has no video.'}
        </ToolVerdict>
      )}

      {run.status === 'done' && holder && video && (
        <>
          <ToolVerdict tone="pass" title={fromQuote ? 'Video in the quoted post' : 'Video found'} icon={<Check size={18} strokeWidth={2.6} />}>
            {fromQuote
              ? 'This post quotes a video post. These files are that post’s.'
              : 'Pick a format to save.'}
          </ToolVerdict>

          <ToolSection title="Video" meta={author ? `@${author}` : undefined}>
            <ToolCard>
              <video
                className="fn-tool-video-player"
                src={videoFileUrl(holder.identity.pds, holder.identity.did, video.cid)}
                poster={videoThumbnailUrl(holder.identity.did, video.cid)}
                controls
                preload="metadata"
                playsInline
                style={video.aspectRatio ? { aspectRatio: `${video.aspectRatio.width} / ${video.aspectRatio.height}` } : undefined}
                aria-label={video.alt || 'The post’s video'}
              />
              <ToolFacts>
                {video.alt && (
                  <ToolFact label="Alt text" plain wide>
                    {video.alt}
                  </ToolFact>
                )}
                <ToolFact label="Post URI" copy={holder.uri} wide>
                  {holder.uri}
                </ToolFact>
              </ToolFacts>
              {explorePath && (
                <div className="fn-tool-actions">
                  <Link href={explorePath} prefetch={false} className="fx-btn fx-btn-sm">
                    Open in the Explorer
                  </Link>
                </div>
              )}
            </ToolCard>
          </ToolSection>

          <ToolSection title="Download">
            <ToolCard>
              <ul className="fn-tool-video-files">
                {files.map((file) => (
                  <FileRow key={file.id} file={file} expected={file.id === 'video' ? video.size : null} />
                ))}
              </ul>
            </ToolCard>
          </ToolSection>

          {playlist && (
            <ToolSection title="Stream" meta="For a player or ffmpeg">
              <ToolCard className="fn-tool-video-stream">
                <ToolCode copy={playlist} label="stream link">
                  {playlist}
                </ToolCode>
                <ToolCode
                  copy={ffmpegCommand(playlist, `${videoFileStem(author, holder.rkey)}.mp4`)}
                  label="ffmpeg command"
                >
                  {ffmpegCommand(playlist, `${videoFileStem(author, holder.rkey)}.mp4`)}
                </ToolCode>
              </ToolCard>
            </ToolSection>
          )}
        </>
      )}

      {!raw && (
        <ToolIntro
          title="What you can save"
          items={[
            { term: 'Video', text: 'The MP4 as stored on the author’s PDS.' },
            { term: 'Captions', text: 'Each caption track the author added, as WebVTT.' },
            { term: 'Thumbnail', text: 'The still Bluesky made for the video.' },
            {
              term: 'Stream',
              text: 'The HLS link Bluesky plays, with every quality it made, for VLC or ffmpeg.',
            },
          ]}
        />
      )}
    </ToolShell>
  );
}
