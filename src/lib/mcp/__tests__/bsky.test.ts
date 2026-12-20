import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerBskyTools } from '@/lib/mcp/tools/bsky';
import { TOOL_GROUPS } from '@/lib/mcp/catalog';
import {
  captureRegistrations,
  resultBody,
  MAX_DESCRIPTION_LENGTH,
} from '@/lib/mcp/__tests__/harness';

const { tools } = captureRegistrations(registerBskyTools);

test('registers exactly the Bluesky-layer tools the catalog documents', () => {
  const documented = TOOL_GROUPS.find((g) => g.id === 'bluesky')!.tools.map((t) => t.name);
  assert.deepEqual([...tools.keys()].sort(), [...documented].sort());
});

test('every tool carries a title, a bounded description, and read-only annotations', () => {
  for (const tool of tools.values()) {
    assert.ok(tool.config.title, `${tool.name} has no title`);
    assert.ok(
      (tool.config.description ?? '').length <= MAX_DESCRIPTION_LENGTH,
      `${tool.name} description exceeds the budget`,
    );
    assert.equal(tool.config.annotations?.readOnlyHint, true, tool.name);
    assert.equal(tool.config.annotations?.openWorldHint, true, tool.name);
  }
});

test('get_profile bounds the identifier batch to 1-25', () => {
  const schema = tools.get('get_profile')!.config.inputSchema!;
  assert.equal(schema.safeParse({ identifiers: [] }).success, false);
  assert.equal(
    schema.safeParse({ identifiers: Array.from({ length: 26 }, (_, i) => `a${i}.test`) }).success,
    false,
  );
  assert.equal(schema.safeParse({ identifiers: ['alice.test'] }).success, true);
});

test('search schemas bound query length and page sizes', () => {
  const posts = tools.get('search_posts')!.config.inputSchema!;
  assert.equal(posts.safeParse({}).success, false);
  assert.equal(posts.safeParse({ query: 'x'.repeat(301) }).success, false);
  assert.equal(posts.safeParse({ query: 'atproto', limit: 101 }).success, false);
  assert.equal(posts.safeParse({ query: 'atproto', sort: 'newest' }).success, false);
  assert.equal(posts.safeParse({ query: 'atproto', sort: 'latest', limit: 100 }).success, true);

  const actors = tools.get('search_actors')!.config.inputSchema!;
  assert.equal(actors.safeParse({ query: 'x'.repeat(101) }).success, false);
  assert.equal(actors.safeParse({ query: 'dame', limit: 101 }).success, false);
  assert.equal(actors.safeParse({ query: 'dame', limit: 100 }).success, true);
  // The AppView pages actor search, so the cap is a page size, not a wall.
  assert.equal(actors.safeParse({ query: 'dame', cursor: 'abc' }).success, true);
});

test('the new feed and graph tools bound their inputs', () => {
  const feed = tools.get('get_author_feed')!.config.inputSchema!;
  assert.equal(feed.safeParse({}).success, false);
  assert.equal(feed.safeParse({ actor: 'dame.is', limit: 101 }).success, false);
  assert.equal(feed.safeParse({ actor: 'dame.is', filter: 'everything' }).success, false);
  assert.equal(feed.safeParse({ actor: 'dame.is', filter: 'posts_no_replies', limit: 100 }).success, true);

  const trends = tools.get('get_trends')!.config.inputSchema!;
  assert.equal(trends.safeParse({ limit: 26 }).success, false);
  assert.equal(trends.safeParse({}).success, true);

  const follows = tools.get('get_follows')!.config.inputSchema!;
  assert.equal(follows.safeParse({}).success, false);
  assert.equal(follows.safeParse({ actor: 'dame.is', limit: 101 }).success, false);
  assert.equal(follows.safeParse({ actor: 'dame.is', direction: 'mutuals' }).success, false);
  assert.equal(follows.safeParse({ actor: 'dame.is' }).success, true, 'direction is optional');
  assert.equal(follows.safeParse({ actor: 'dame.is', direction: 'followers' }).success, true);
  assert.equal(tools.has('get_followers'), false, 'merged into get_follows');

  const eng = tools.get('get_post_engagement')!.config.inputSchema!;
  assert.equal(eng.safeParse({ uri: 'at://x/y/z' }).success, false, 'kind required');
  assert.equal(eng.safeParse({ uri: 'at://x/y/z', kind: 'boosts' }).success, false);
  assert.equal(eng.safeParse({ uri: 'at://x/y/z', kind: 'likes' }).success, true);
});

test('get_profile diverts malformed identifiers to notFound without failing the batch', async () => {
  // All-malformed → no network call, and every input lands in notFound rather
  // than 400-ing the batch (the poisoning bug the reviewer caught).
  const result = await tools.get('get_profile')!.handler({ identifiers: ['alice', 'John Doe'] });
  assert.notEqual(result.isError, true);
  const body = resultBody(result);
  assert.deepEqual(body.profiles, []);
  assert.deepEqual((body.notFound as string[]).sort(), ['John Doe', 'alice'].sort());
});

test('get_follows reads follows by default and followers when asked', async () => {
  const originalFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    urls.push(url);
    const card = { did: 'did:plc:other', handle: 'other.example' };
    const body = url.includes('getFollowers') ? { followers: [card], cursor: 'next' } : { follows: [card] };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    const handler = tools.get('get_follows')!.handler;

    const follows = resultBody(await handler({ actor: '@alice.example' }));
    assert.equal(follows.direction, 'follows');
    assert.equal(follows.count, 1);
    assert.equal(follows.cursor, null);
    assert.match(urls[0], /app\.bsky\.graph\.getFollows\?actor=alice\.example/);

    const followers = resultBody(await handler({ actor: 'alice.example', direction: 'followers', limit: 10 }));
    assert.equal(followers.direction, 'followers');
    assert.equal(followers.count, 1);
    assert.equal(followers.cursor, 'next');
    assert.match(urls[1], /app\.bsky\.graph\.getFollowers\?actor=alice\.example&limit=10/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('get_post_engagement rejects a non-at:// uri offline', async () => {
  const result = await tools.get('get_post_engagement')!.handler({
    uri: 'https://bsky.app/profile/dame.is/post/abc',
    kind: 'likes',
  });
  assert.equal(result.isError, true);
  assert.equal(resultBody(result).code, 'invalid_parameter');
});

test('get_thread rejects addresses that are not Bluesky posts, offline', async () => {
  const handler = tools.get('get_thread')!.handler;

  const wrongCollection = await handler({ uri: 'at://did:plc:abc/com.whtwnd.blog.entry/xyz' });
  assert.equal(resultBody(wrongCollection).code, 'invalid_parameter');

  const bareHandle = await handler({ uri: 'alice.bsky.social' });
  assert.equal(resultBody(bareHandle).code, 'invalid_parameter');

  const unknownUrl = await handler({ uri: 'https://example.com/not-a-post' });
  assert.equal(resultBody(unknownUrl).code, 'invalid_parameter');
});
