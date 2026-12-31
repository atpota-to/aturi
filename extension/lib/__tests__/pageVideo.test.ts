import { describe, it, expect } from 'vitest';
import { findPageVideo, videoToolUrl, type ReadPost } from '../pageVideo';

const DID = 'did:plc:videovideovideovideovide';
const QUOTER = 'did:plc:quoterquoterquoterquoter';
const PDS = 'https://pds.example.com';
const POST = 'app.bsky.feed.post';

const videoEmbed = {
  $type: 'app.bsky.embed.video',
  video: {
    $type: 'blob',
    ref: { $link: 'bafkreivideo' },
    mimeType: 'video/mp4',
    size: 4_200_000,
  },
};

function post(over: Partial<ReadPost> & { value: Record<string, unknown> }): ReadPost {
  return {
    atUri: `at://${DID}/${POST}/3kvideo`,
    did: DID,
    pds: PDS,
    author: 'maker.example',
    rkey: '3kvideo',
    ...over,
  };
}

const noQuote = async () => {
  throw new Error('should not read a quote');
};

describe('findPageVideo', () => {
  it("names a post's own video by its author and record key", async () => {
    const found = await findPageVideo(post({ value: { text: 'hi', embed: videoEmbed } }), noQuote);
    expect(found).toEqual({
      url: `${PDS}/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(DID)}&cid=bafkreivideo`,
      fileName: 'maker.example-3kvideo.mp4',
      size: '4.2 MB',
      bytes: 4_200_000,
      fromQuote: false,
      toolUrl: videoToolUrl(`at://${DID}/${POST}/3kvideo`),
    });
  });

  it('finds the video beside a quote', async () => {
    const value = {
      embed: {
        $type: 'app.bsky.embed.recordWithMedia',
        media: videoEmbed,
        record: { record: { uri: `at://${QUOTER}/${POST}/other`, cid: 'bafyq' } },
      },
    };
    const found = await findPageVideo(post({ value }), noQuote);
    expect(found?.fromQuote).toBe(false);
    expect(found?.fileName).toBe('maker.example-3kvideo.mp4');
  });

  it('reads the quoted post when the video is there', async () => {
    const quotedUri = `at://${DID}/${POST}/3kvideo`;
    const quoter = post({
      atUri: `at://${QUOTER}/${POST}/3kquote`,
      did: QUOTER,
      author: 'quoter.example',
      rkey: '3kquote',
      value: { embed: { $type: 'app.bsky.embed.record', record: { uri: quotedUri, cid: 'bafyq' } } },
    });
    const asked: string[] = [];
    const found = await findPageVideo(quoter, async uri => {
      asked.push(uri);
      return post({ value: { embed: videoEmbed } });
    });
    expect(asked).toEqual([quotedUri]);
    expect(found?.fromQuote).toBe(true);
    expect(found?.fileName).toBe('maker.example-3kvideo.mp4');
    expect(found?.toolUrl).toBe(videoToolUrl(quotedUri));
  });

  it('has nothing for a post without a video, or a quote it cannot read', async () => {
    expect(await findPageVideo(post({ value: { text: 'just words' } }), noQuote)).toBeNull();
    const quoter = post({
      value: { embed: { $type: 'app.bsky.embed.record', record: { uri: `at://${QUOTER}/${POST}/x` } } },
    });
    expect(await findPageVideo(quoter, async () => null)).toBeNull();
    expect(
      await findPageVideo(quoter, async () => {
        throw new Error('offline');
      }),
    ).toBeNull();
  });

  it('does not follow a quoted record that is not a post', async () => {
    const value = {
      embed: { $type: 'app.bsky.embed.record', record: { uri: `at://${QUOTER}/app.bsky.graph.list/x` } },
    };
    expect(await findPageVideo(post({ value }), noQuote)).toBeNull();
  });
});

describe('videoToolUrl', () => {
  it("opens aturi.to's downloader on the post, under the parameter the tool reads", () => {
    expect(videoToolUrl(`at://${DID}/${POST}/3kvideo`)).toBe(
      `https://aturi.to/tools/video?post=${encodeURIComponent(`at://${DID}/${POST}/3kvideo`)}`,
    );
  });
});
