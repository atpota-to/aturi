import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchUntrustedImageAsDataUrl } from '@/lib/og-image';

/**
 * The share card fetches a blob from whatever PDS a DID document names, so
 * these cases are the ways that host, or a redirect from it, could point the
 * renderer somewhere it must not go or make it read more than it should.
 */

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Route requests by URL; records each one so a test can see what was asked for. */
function stubFetch(routes: Record<string, () => Response>): string[] {
  const seen: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = input.toString();
    seen.push(url);
    const route = routes[url];
    if (!route) throw new Error(`unexpected fetch ${url}`);
    return route();
  }) as typeof fetch;
  return seen;
}

const image = (bytes: Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}) =>
  new Response(bytes, { status: 200, headers: { 'content-type': 'image/jpeg', ...headers } });

const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

test('reads a JPEG from a public https host', async () => {
  stubFetch({ 'https://pds.example.com/blob': () => image(JPEG) });
  const dataUrl = await fetchUntrustedImageAsDataUrl('https://pds.example.com/blob', { maxBytes: 1000 });
  assert.match(dataUrl, /^data:image\/jpeg;base64,/);
});

test('refuses plain http and private hosts without fetching', async () => {
  const seen = stubFetch({});
  for (const url of [
    'http://pds.example.com/blob',
    'https://localhost/blob',
    'https://169.254.169.254/latest/meta-data',
    'https://10.0.0.5/blob',
  ]) {
    assert.equal(await fetchUntrustedImageAsDataUrl(url, { maxBytes: 1000 }), '');
  }
  assert.deepEqual(seen, []);
});

test('follows a redirect to a public CDN', async () => {
  stubFetch({
    'https://pds.example.com/blob': () => redirect('https://cdn.example.net/b.jpg'),
    'https://cdn.example.net/b.jpg': () => image(JPEG),
  });
  const dataUrl = await fetchUntrustedImageAsDataUrl('https://pds.example.com/blob', { maxBytes: 1000 });
  assert.match(dataUrl, /^data:image\/jpeg;base64,/);
});

test('stops at a redirect into a private address', async () => {
  const seen = stubFetch({
    'https://pds.example.com/blob': () => redirect('https://127.0.0.1/secret'),
  });
  assert.equal(await fetchUntrustedImageAsDataUrl('https://pds.example.com/blob', { maxBytes: 1000 }), '');
  assert.deepEqual(seen, ['https://pds.example.com/blob']);
});

test('gives up on an endless redirect chain', async () => {
  stubFetch({
    'https://a.example.com/': () => redirect('https://b.example.com/'),
    'https://b.example.com/': () => redirect('https://a.example.com/'),
  });
  assert.equal(await fetchUntrustedImageAsDataUrl('https://a.example.com/', { maxBytes: 1000 }), '');
});

test('drops a body past maxBytes, whatever the headers say', async () => {
  const big = new Uint8Array(5000);
  big.set(JPEG);
  stubFetch({ 'https://pds.example.com/declared': () => image(big, { 'content-length': '5000' }) });
  assert.equal(await fetchUntrustedImageAsDataUrl('https://pds.example.com/declared', { maxBytes: 1000 }), '');

  // No Content-Length: the stream itself is cut off.
  stubFetch({
    'https://pds.example.com/streamed': () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(JPEG);
            controller.enqueue(new Uint8Array(4000));
            controller.close();
          },
        }),
        { status: 200 },
      ),
  });
  assert.equal(await fetchUntrustedImageAsDataUrl('https://pds.example.com/streamed', { maxBytes: 1000 }), '');
});

test('decides the format from the bytes, not the header', async () => {
  stubFetch({ 'https://pds.example.com/svg': () => image(SVG, { 'content-type': 'image/jpeg' }) });
  assert.equal(await fetchUntrustedImageAsDataUrl('https://pds.example.com/svg', { maxBytes: 1000 }), '');

  stubFetch({ 'https://pds.example.com/jpg': () => image(JPEG, { 'content-type': 'application/octet-stream' }) });
  assert.match(
    await fetchUntrustedImageAsDataUrl('https://pds.example.com/jpg', { maxBytes: 1000 }),
    /^data:image\/jpeg;base64,/,
  );
});

test('an error status reads as no image', async () => {
  stubFetch({ 'https://pds.example.com/missing': () => new Response('not found', { status: 404 }) });
  assert.equal(await fetchUntrustedImageAsDataUrl('https://pds.example.com/missing', { maxBytes: 1000 }), '');
});
