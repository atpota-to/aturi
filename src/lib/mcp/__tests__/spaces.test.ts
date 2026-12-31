import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerSpaceTools, type SpaceToolDeps } from '@/lib/mcp/tools/spaces';
import type { GuardedIdentity } from '@/lib/mcp/identityResolve';
import { McpToolError } from '@/lib/mcp/errors';
import {
  captureRegistrations,
  MAX_DESCRIPTION_LENGTH,
  resultBody,
} from '@/lib/mcp/__tests__/harness';

/*
 * The space tools run end to end here against a stubbed network. Identity
 * resolution and the host guard are injected, so nothing touches DNS; every
 * fetch the tools make goes through the stub below, which plays a space host,
 * a writer's PDS and a group host.
 */

const AUTHORITY = 'did:plc:authorityaaaaaaaaaaaaaaa';
const WRITER = 'did:plc:writerbbbbbbbbbbbbbbbbbbb';
const HOST = 'https://host.example';
const WRITER_PDS = 'https://writer.example';
const SPACE_TYPE = 'com.example.space';
const SPACE = `at:space/${AUTHORITY}/${SPACE_TYPE}/self`;

function identity(did: string, pds: string, handle: string | null): GuardedIdentity {
  return { did, handle, pds, alsoKnownAs: [], services: [] };
}

const IDENTITIES: Record<string, GuardedIdentity> = {
  [AUTHORITY]: identity(AUTHORITY, HOST, 'riders.host.example'),
  'riders.host.example': identity(AUTHORITY, HOST, 'riders.host.example'),
  [WRITER]: identity(WRITER, WRITER_PDS, 'alex.writer.example'),
};

const deps: SpaceToolDeps = {
  async resolveIdentity(identifier) {
    const found = IDENTITIES[identifier];
    if (!found) throw new McpToolError('not_found', `no such identity: ${identifier}`);
    return found;
  },
  async guardHost(input) {
    const url = new URL(/^https?:\/\//.test(input) ? input : `https://${input}`);
    if (url.hostname === 'localhost') throw new McpToolError('invalid_parameter', 'private');
    return url.origin;
  },
  async findSchema(nsid) {
    return {
      status: 'found',
      did: 'did:plc:publisher',
      resolvedVia: '_lexicon DNS',
      record: {
        uri: `at://did:plc:publisher/com.atproto.lexicon.schema/${nsid}`,
        cid: 'bafyschema',
        value: {
          lexicon: 1,
          id: nsid,
          defs: {
            main: {
              type: 'space',
              key: 'literal:self',
              title: 'Example space',
              collections: ['com.example.thing'],
            },
          },
        },
      },
    };
  },
};

const { tools } = captureRegistrations((server) => registerSpaceTools(server, deps));

/* ---------------------------------------------------------------- the stub */

function b64url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** A credential shaped like the host's: only its claims are ever read. */
function credentialFor(kid: string): string {
  const now = Math.floor(Date.now() / 1000);
  return `${b64url({ alg: 'ES256', typ: 'JWT' })}.${b64url({ cnf: { kid }, iat: now, exp: now + 600 })}.sig`;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

type Seen = { url: URL; method: string; headers: Headers; body: string | null };

/**
 * Install a fetch that answers by route. `publicSpaces` decides which space
 * refs the host issues anonymous credentials for; everything else is refused
 * with `refusal`, the way a members-only space answers.
 */
async function withNetwork<T>(
  opts: {
    publicSpaces: string[];
    refusal?: { status: number; error: string };
    routes?: (url: URL, seen: Seen) => Response | undefined;
  },
  run: (seen: Seen[]) => Promise<T>,
): Promise<T> {
  const seen: Seen[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input : input.url);
    const entry: Seen = {
      url,
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : null,
    };
    seen.push(entry);

    if (url.pathname === '/xrpc/com.atproto.space.authorizeSpaceSync') {
      const body = JSON.parse(entry.body ?? '{}') as { space?: string; credentialKey?: string };
      if (body.space && opts.publicSpaces.includes(body.space)) {
        return json({ credential: credentialFor(body.credentialKey ?? '') });
      }
      const refusal = opts.refusal ?? { status: 403, error: 'NotAuthorized' };
      return json({ error: refusal.error, message: 'no' }, refusal.status);
    }
    const routed = opts.routes?.(url, entry);
    if (routed) return routed;
    return json({ error: 'MethodNotImplemented' }, 501);
  }) as typeof fetch;
  try {
    return await run(seen);
  } finally {
    globalThis.fetch = original;
  }
}

/* ----------------------------------------------------------------- surface */

test('registers exactly the space and group tools', () => {
  assert.deepEqual(
    [...tools.keys()].sort(),
    ['get_group', 'get_space', 'get_space_record', 'list_groups', 'list_space_records'],
  );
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

/* ------------------------------------------------------- offline validation */

test('get_space refuses what is not a space ref, before touching the network', async () => {
  const cases = [
    'at://did:plc:abc/app.bsky.feed.post/3k7', // a public record
    'at:space/alice.example/com.example.space/self', // a handle authority
    'at:space/did:plc:abc/notansid/self', // not an NSID
    `${SPACE}/${WRITER}/com.example.thing/3k7`, // a record inside the space
    'hello',
  ];
  await withNetwork({ publicSpaces: [] }, async (seen) => {
    for (const space of cases) {
      const result = await tools.get('get_space')!.handler({ space });
      assert.equal(result.isError, true, space);
      assert.equal(resultBody(result).code, 'invalid_parameter', space);
    }
    assert.equal(seen.length, 0);
  });
});

test('get_space_record wants a full record address', async () => {
  const result = await tools.get('get_space_record')!.handler({ uri: SPACE });
  assert.equal(resultBody(result).code, 'invalid_parameter');
});

test('list_space_records rejects a non-NSID collection', async () => {
  const result = await tools.get('list_space_records')!.handler({ space: SPACE, collection: 'nope' });
  assert.equal(resultBody(result).code, 'invalid_parameter');
});

test('list_groups refuses a host the guard refuses', async () => {
  const result = await tools.get('list_groups')!.handler({ host: 'localhost' });
  assert.equal(result.isError, true);
  assert.equal(resultBody(result).code, 'invalid_parameter');
});

/* ---------------------------------------------------------------- get_space */

test('get_space on a public space lists its writers through an anonymous credential', async () => {
  // The alpha spelling goes in; the canonical one comes out and goes on the wire.
  const legacy = `at://${AUTHORITY}/space/${SPACE_TYPE}/self`;

  await withNetwork(
    {
      publicSpaces: [SPACE],
      routes: (url) => {
        if (url.origin === HOST && url.pathname === '/xrpc/com.atproto.space.listWriters') {
          assert.equal(url.searchParams.get('space'), SPACE);
          return json({
            repos: [
              { $type: 'com.atproto.space.defs#repoWrite', repo: AUTHORITY, repoRev: 'r1', data: { $bytes: '' }, spaceRev: 's1' },
              { $type: 'com.atproto.space.defs#repoRemoved', repo: WRITER, spaceRev: 's2' },
            ],
            cursor: 'next',
          });
        }
        return undefined;
      },
    },
    async (seen) => {
      const result = await tools.get('get_space')!.handler({ space: legacy });
      assert.equal(result.isError, undefined, JSON.stringify(resultBody(result)));
      const body = resultBody(result);

      assert.equal(body.space, SPACE);
      assert.equal(body.readable, true);
      assert.deepEqual(body.authority, { did: AUTHORITY, handle: 'riders.host.example', host: 'host.example' });
      assert.equal((body.declaration as { name: string }).name, 'Example space');
      assert.deepEqual(body.writers, [
        { did: AUTHORITY, removed: false, spaceRev: 's1' },
        { did: WRITER, removed: true, spaceRev: 's2' },
      ]);
      assert.equal(body.writersCursor, 'next');
      assert.match(String((body.links as { explore: string }).explore), /\/explore\/.+\/space\/com\.example\.space\/self$/);

      // The exchange asked for an anonymous credential: no delegation token,
      // and a did:key to bind to.
      const exchange = seen.find((s) => s.url.pathname.endsWith('authorizeSpaceSync'))!;
      const sent = JSON.parse(exchange.body!) as Record<string, unknown>;
      assert.equal(sent.space, SPACE);
      assert.equal(sent.delegationToken, undefined);
      assert.match(String(sent.credentialKey), /^did:key:z/);

      // The writer listing presented that credential to the authority.
      const listing = seen.find((s) => s.url.pathname.endsWith('listWriters'))!;
      assert.match(listing.headers.get('authorization') ?? '', /^Atproto-Space-Credential /);
      assert.equal(listing.headers.get('atproto-space-audience'), AUTHORITY);
      assert.ok(listing.headers.get('signature'));
    },
  );
});

test('get_space on a members-only space answers readable: false, not an error', async () => {
  await withNetwork({ publicSpaces: [], refusal: { status: 400, error: 'SpaceNotFound' } }, async (seen) => {
    const result = await tools.get('get_space')!.handler({ space: SPACE });
    assert.equal(result.isError, undefined);
    const body = resultBody(result);
    assert.equal(body.readable, false);
    assert.equal(body.writers, null);
    const refusal = body.refusal as { code: string; reason: string };
    assert.equal(refusal.code, 'SpaceNotFound');
    // The overloaded answer stays overloaded.
    assert.match(refusal.reason, /does not show which/);
    // The type declaration still answers, since it is public by nature.
    assert.equal((body.declaration as { name: string }).name, 'Example space');
    assert.ok(!seen.some((s) => s.url.pathname.endsWith('listWriters')));
  });
});

test('a host failure with no XRPC error is an upstream error, not a refusal', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response('<html>bad gateway</html>', { status: 502 })) as typeof fetch;
  try {
    const result = await tools.get('get_space')!.handler({ space: SPACE });
    assert.equal(result.isError, true);
    assert.equal(resultBody(result).code, 'upstream_error');
  } finally {
    globalThis.fetch = original;
  }
});

test('an oversized answer from a space host is refused, not buffered', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('{}', { status: 200, headers: { 'content-length': String(50 * 1024 * 1024) } })) as typeof fetch;
  try {
    const result = await tools.get('get_space')!.handler({ space: SPACE });
    assert.equal(result.isError, true);
  } finally {
    globalThis.fetch = original;
  }
});

/* ------------------------------------------------------- list_space_records */

test('list_space_records reads one writer from their own PDS, addressed to them', async () => {
  await withNetwork(
    {
      publicSpaces: [SPACE],
      routes: (url) => {
        if (url.origin === WRITER_PDS && url.pathname === '/xrpc/com.atproto.space.listRecords') {
          assert.equal(url.searchParams.get('repo'), WRITER);
          assert.equal(url.searchParams.get('collection'), 'com.example.thing');
          return json({
            records: [{ collection: 'com.example.thing', rkey: '3k7', cid: 'bafyrec', value: { text: 'hi' } }],
            cursor: 'more',
          });
        }
        return undefined;
      },
    },
    async (seen) => {
      const result = await tools.get('list_space_records')!.handler({
        space: SPACE,
        repo: WRITER,
        collection: 'com.example.thing',
      });
      assert.equal(result.isError, undefined, JSON.stringify(resultBody(result)));
      const body = resultBody(result);
      assert.equal(body.readable, true);
      assert.equal(body.count, 1);
      assert.equal(body.cursor, 'more');
      assert.deepEqual(body.records, [
        {
          uri: `${SPACE}/${WRITER}/com.example.thing/3k7`,
          collection: 'com.example.thing',
          rkey: '3k7',
          cid: 'bafyrec',
          value: { text: 'hi' },
        },
      ]);

      // The credential was minted at the authority's host and presented at
      // the writer's, to the writer.
      assert.equal(seen.find((s) => s.url.pathname.endsWith('authorizeSpaceSync'))!.url.origin, HOST);
      const read = seen.find((s) => s.url.pathname.endsWith('listRecords'))!;
      assert.equal(read.headers.get('atproto-space-audience'), WRITER);
    },
  );
});

test('list_space_records keeps RepoNotFound overloaded rather than calling the account empty', async () => {
  await withNetwork(
    {
      publicSpaces: [SPACE],
      routes: (url) =>
        url.pathname === '/xrpc/com.atproto.space.listRecords' ? json({ error: 'RepoNotFound' }, 400) : undefined,
    },
    async () => {
      const result = await tools.get('list_space_records')!.handler({ space: SPACE, repo: WRITER });
      assert.equal(result.isError, undefined);
      const body = resultBody(result);
      assert.equal(body.count, 0);
      assert.match(String(body.note), /does not mean the account is empty/);
    },
  );
});

/* ---------------------------------------------------------------- get_group */

const HOST_META = `at://${AUTHORITY}/space/fyi.opensocial.meta/self`;
const CANONICAL_META = `at:space/${AUTHORITY}/fyi.opensocial.meta/self`;

function groupRoutes(extra?: (url: URL) => Response | undefined) {
  return (url: URL): Response | undefined => {
    if (url.origin === HOST && url.pathname === '/xrpc/com.atproto.repo.getRecord') {
      if (url.searchParams.get('collection') === 'fyi.opensocial.declaration') {
        return json({
          uri: `at://${AUTHORITY}/fyi.opensocial.declaration/self`,
          cid: 'bafydecl',
          value: { $type: 'fyi.opensocial.declaration', meta: HOST_META, createdAt: '2026-09-24T17:37:00.000Z' },
        });
      }
      return json({ error: 'RecordNotFound' }, 400);
    }
    return extra?.(url);
  };
}

test('get_group falls back to the host listing when the meta space is not public', async () => {
  await withNetwork(
    {
      publicSpaces: [],
      routes: groupRoutes((url) =>
        url.pathname === '/xrpc/fyi.opensocial.listGroups'
          ? json({
              groups: [
                { did: 'did:plc:someoneelse', displayName: 'Other' },
                {
                  did: AUTHORITY,
                  handle: 'riders.host.example',
                  displayName: 'Rainshadow Riders',
                  description: 'Seattle-based cycling club',
                  joinPolicy: 'approval',
                  avatar: 'bafyavatar',
                  meta: HOST_META,
                  rules: [{ title: 'Be kind', text: 'Ride safe.' }],
                },
              ],
            })
          : undefined,
      ),
    },
    async () => {
      const result = await tools.get('get_group')!.handler({ identifier: 'riders.host.example' });
      assert.equal(result.isError, undefined, JSON.stringify(resultBody(result)));
      const body = resultBody(result);
      assert.equal(body.isGroup, true);
      assert.deepEqual(body.declarations, { standard: false, referenceHost: true });
      assert.deepEqual(body.spaces, {
        meta: CANONICAL_META,
        members: `at:space/${AUTHORITY}/fyi.opensocial.members/self`,
      });
      assert.equal(body.profileSource, 'host_listing');
      assert.deepEqual(body.profile, {
        displayName: 'Rainshadow Riders',
        description: 'Seattle-based cycling club',
        website: null,
        avatarCid: 'bafyavatar',
        joinPolicy: 'approval',
      });
      assert.deepEqual(body.rules, [{ title: 'Be kind', text: 'Ride safe.' }]);
      assert.equal((body.metaRefusal as { code: string }).code, 'NotAuthorized');
    },
  );
});

test('get_group reads the profile and rules from a public meta space', async () => {
  await withNetwork(
    {
      publicSpaces: [CANONICAL_META],
      routes: groupRoutes((url) => {
        if (url.origin === HOST && url.pathname === '/xrpc/com.atproto.space.listRecords') {
          assert.equal(url.searchParams.get('space'), CANONICAL_META);
          return json({
            records: [
              {
                collection: 'fyi.opensocial.profile',
                rkey: 'self',
                cid: 'bafyp',
                value: {
                  displayName: 'Rainshadow Riders',
                  joinPolicy: 'open',
                  avatar: { $type: 'blob', ref: { $link: 'bafyavatar' }, mimeType: 'image/png', size: 1 },
                },
              },
              { collection: 'fyi.opensocial.rule', rkey: 'b', cid: 'c2', value: { title: 'Second', text: 'Two', order: 2 } },
              { collection: 'fyi.opensocial.rule', rkey: 'a', cid: 'c1', value: { title: 'First', text: 'One', order: 1 } },
            ],
          });
        }
        return undefined;
      }),
    },
    async (seen) => {
      const result = await tools.get('get_group')!.handler({ identifier: AUTHORITY });
      assert.equal(result.isError, undefined, JSON.stringify(resultBody(result)));
      const body = resultBody(result);
      assert.equal(body.profileSource, 'meta_space');
      assert.equal((body.profile as { avatarCid: string }).avatarCid, 'bafyavatar');
      assert.equal((body.profile as { joinPolicy: string }).joinPolicy, 'open');
      assert.deepEqual(body.rules, [
        { title: 'First', text: 'One' },
        { title: 'Second', text: 'Two' },
      ]);
      assert.equal(body.metaRefusal, null);
      // The host listing is the fallback, so a meta space that answered means
      // it is never asked.
      assert.ok(!seen.some((s) => s.url.pathname === '/xrpc/fyi.opensocial.listGroups'));
    },
  );
});

test('get_group says plainly when it finds no sign of a group', async () => {
  await withNetwork(
    {
      publicSpaces: [],
      routes: (url) =>
        url.pathname === '/xrpc/com.atproto.repo.getRecord' ? json({ error: 'RecordNotFound' }, 400) : undefined,
    },
    async () => {
      const result = await tools.get('get_group')!.handler({ identifier: WRITER });
      assert.equal(result.isError, undefined);
      const body = resultBody(result);
      assert.equal(body.isGroup, false);
      assert.match(String(body.note), /not proof/);
    },
  );
});

/* -------------------------------------------------------------- list_groups */

test('list_groups filters the host listing and canonicalizes space addresses', async () => {
  await withNetwork(
    {
      publicSpaces: [],
      routes: (url) =>
        url.origin === HOST && url.pathname === '/xrpc/fyi.opensocial.listGroups'
          ? json({
              groups: [
                { did: AUTHORITY, displayName: 'Rainshadow Riders', description: 'Cycling', meta: HOST_META },
                { did: WRITER, displayName: 'Knitting circle', description: 'Yarn' },
                { did: 'did:plc:third', displayName: 'Night riders', deactivated: true },
              ],
            })
          : undefined,
    },
    async () => {
      const result = await tools.get('list_groups')!.handler({ host: 'host.example', query: 'RIDERS', limit: 1 });
      assert.equal(result.isError, undefined, JSON.stringify(resultBody(result)));
      const body = resultBody(result);
      assert.equal(body.host, 'host.example');
      assert.equal(body.total, 2);
      assert.equal(body.count, 1);
      const [first] = body.groups as Array<Record<string, unknown>>;
      assert.equal(first.did, AUTHORITY);
      assert.deepEqual(first.spaces, { meta: CANONICAL_META, members: null });
    },
  );
});

test('list_groups reports a host without the listing as not found', async () => {
  await withNetwork({ publicSpaces: [] }, async () => {
    const result = await tools.get('list_groups')!.handler({ host: 'host.example' });
    assert.equal(result.isError, true);
    assert.equal(resultBody(result).code, 'not_found');
  });
});
