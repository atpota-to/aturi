import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extensionFor,
  ffmpegCommand,
  formatBytes,
  quotedPostUri,
  videoFileStem,
  videoFiles,
  videoOfPost,
  videoPlaylistUrl,
  videoThumbnailUrl,
} from '@/utils/postVideo';

const DID = 'did:plc:z72i7hdynmk6r22z27h6tvur';
const CID = 'bafkreivideo';
const PDS = 'https://pds.example.com';

const videoEmbed = {
  $type: 'app.bsky.embed.video',
  video: { $type: 'blob', ref: { $link: CID }, mimeType: 'video/mp4', size: 26296064 },
  aspectRatio: { width: 1280, height: 720 },
  alt: '  a cat  ',
  captions: [{ lang: 'en', file: { $type: 'blob', ref: { $link: 'bafkreicaptions' }, mimeType: 'text/vtt', size: 900 } }],
};

test('a post’s own video is read with its size, alt text, shape and captions', () => {
  const video = videoOfPost({ text: '', embed: videoEmbed });
  assert.deepEqual(video, {
    cid: CID,
    mimeType: 'video/mp4',
    size: 26296064,
    alt: 'a cat',
    aspectRatio: { width: 1280, height: 720 },
    captions: [{ lang: 'en', cid: 'bafkreicaptions', mimeType: 'text/vtt' }],
  });
});

test('a quote’s media counts as the post’s own video', () => {
  const record = {
    embed: {
      $type: 'app.bsky.embed.recordWithMedia',
      record: { $type: 'app.bsky.embed.record', record: { uri: `at://${DID}/app.bsky.feed.post/3k`, cid: 'x' } },
      media: videoEmbed,
    },
  };
  assert.equal(videoOfPost(record)?.cid, CID);
  assert.equal(quotedPostUri(record), `at://${DID}/app.bsky.feed.post/3k`);
});

test('a post without a video has none, and names the post it quotes', () => {
  assert.equal(videoOfPost({ text: 'hi' }), null);
  assert.equal(videoOfPost({ embed: { $type: 'app.bsky.embed.images', images: [] } }), null);
  assert.equal(videoOfPost({ embed: { $type: 'app.bsky.embed.video' } }), null, 'a video embed with no blob');
  const quote = { embed: { $type: 'app.bsky.embed.record', record: { uri: `at://${DID}/app.bsky.feed.post/3q`, cid: 'x' } } };
  assert.equal(videoOfPost(quote), null);
  assert.equal(quotedPostUri(quote), `at://${DID}/app.bsky.feed.post/3q`);
  const feed = { embed: { $type: 'app.bsky.embed.record', record: { uri: `at://${DID}/app.bsky.feed.generator/f`, cid: 'x' } } };
  assert.equal(quotedPostUri(feed), null, 'only a quoted post can hold a video');
});

test('the legacy blob shape and missing fields fall back sensibly', () => {
  const video = videoOfPost({ embed: { $type: 'app.bsky.embed.video', video: { cid: CID } } });
  assert.deepEqual(video, { cid: CID, mimeType: 'video/mp4', size: null, alt: '', aspectRatio: null, captions: [] });
});

test('stream and thumbnail addresses carry the DID encoded', () => {
  assert.equal(
    videoPlaylistUrl(DID, CID),
    'https://video.bsky.app/watch/did%3Aplc%3Az72i7hdynmk6r22z27h6tvur/bafkreivideo/playlist.m3u8',
  );
  assert.equal(
    videoThumbnailUrl(DID, CID),
    'https://video.bsky.app/watch/did%3Aplc%3Az72i7hdynmk6r22z27h6tvur/bafkreivideo/thumbnail.jpg',
  );
  assert.equal(ffmpegCommand('https://v/p.m3u8', 'a.mp4'), 'ffmpeg -i "https://v/p.m3u8" -c copy "a.mp4"');
});

test('file names are safe and say whose post they came from', () => {
  assert.equal(videoFileStem('alice.bsky.social', '3n4fy7n3twx2k'), 'alice.bsky.social-3n4fy7n3twx2k');
  assert.equal(videoFileStem('@alice.test', 'k'), 'alice.test-k');
  assert.equal(videoFileStem(DID, 'k'), 'did-plc-z72i7hdynmk6r22z27h6tvur-k');
  assert.equal(videoFileStem('', ''), 'video');
  assert.equal(extensionFor('video/quicktime', 'mp4'), 'mov');
  assert.equal(extensionFor('video/x-unknown', 'mp4'), 'mp4');
  assert.equal(formatBytes(26296064), '26.3 MB');
  assert.equal(formatBytes(null), '');
});

test('every format is listed, the video first and the thumbnail last', () => {
  const video = videoOfPost({ embed: videoEmbed });
  assert.ok(video);
  const files = videoFiles(video, { pds: `${PDS}/`, did: DID, author: 'alice.test', rkey: '3k' });
  assert.deepEqual(
    files.map((file) => [file.id, file.fileName]),
    [
      ['video', 'alice.test-3k.mp4'],
      ['caption-0', 'alice.test-3k.en.vtt'],
      ['thumbnail', 'alice.test-3k.jpg'],
    ],
  );
  assert.equal(files[0].url, `${PDS}/xrpc/com.atproto.sync.getBlob?did=did%3Aplc%3Az72i7hdynmk6r22z27h6tvur&cid=${CID}`);
  assert.equal(files[0].label, 'Video (MP4)');
  assert.equal(files[0].note, '26.3 MB');
});

test('a caption’s language cannot leave its file name', () => {
  const embed = { ...videoEmbed, captions: [{ lang: '../x', file: { ref: { $link: 'c' } } }] };
  const video = videoOfPost({ embed });
  assert.ok(video);
  const files = videoFiles(video, { pds: PDS, did: DID, author: 'a.test', rkey: 'k' });
  assert.equal(files[1].fileName, 'a.test-k.x.vtt');
});
