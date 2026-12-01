import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchCachedCredBlueScore } from '@/utils/credBlueScore';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function answer(respond: () => Response | Promise<Response>) {
  globalThis.fetch = (async () => respond()) as typeof fetch;
}

const SCORE = {
  handle: 'alice.test',
  did: 'did:plc:alice',
  scores: { combined: 512, bluesky: 300, atproto: 212 },
};

test('a cached score is scored', async () => {
  answer(() => new Response(JSON.stringify(SCORE), { status: 200 }));
  assert.deepEqual(await fetchCachedCredBlueScore('alice.test'), { status: 'scored', score: SCORE });
});

test('204 and 404 mean the account has not been scored', async () => {
  answer(() => new Response(null, { status: 204 }));
  assert.deepEqual(await fetchCachedCredBlueScore('alice.test'), { status: 'unscored' });
  answer(() => new Response('{}', { status: 404 }));
  assert.deepEqual(await fetchCachedCredBlueScore('alice.test'), { status: 'unscored' });
});

// An outage is not "not scored yet": the tile and badge say something
// different for each.
test('an error status, a failed request or a bad body is unavailable, not unscored', async () => {
  answer(() => new Response('{}', { status: 502 }));
  assert.deepEqual(await fetchCachedCredBlueScore('alice.test'), { status: 'unavailable' });
  answer(() => Promise.reject(new TypeError('Failed to fetch')));
  assert.deepEqual(await fetchCachedCredBlueScore('alice.test'), { status: 'unavailable' });
  answer(() => new Response('not json', { status: 200 }));
  assert.deepEqual(await fetchCachedCredBlueScore('alice.test'), { status: 'unavailable' });
});

test('no identifier asks nothing', async () => {
  let asked = false;
  answer(() => {
    asked = true;
    return new Response(null, { status: 204 });
  });
  assert.deepEqual(await fetchCachedCredBlueScore(''), { status: 'unscored' });
  assert.equal(asked, false);
});
