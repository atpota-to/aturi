/**
 * Pure halves of the space client. Nothing here touches the network: the
 * DID-document extractors, the space type declaration parser, the URL join,
 * the error classifier and the pagination walker are all deterministic, and
 * the write and administrative methods are driven through a stub transport
 * that records what they would have sent.
 *
 * The extension's Vitest harness is the only node-environment suite in the
 * repo that can reach `src/utils/**` (via the `@aturi` alias), so these modules
 * are tested from here even though the extension never imports them at runtime.
 */

import { describe, it, expect } from 'vitest';
import type { DidDocument } from '@aturi/didResolver';
import { extractKemKey } from '@aturi/atproto/spaceIdentity';
import {
  lexiconAuthorityDomain,
  parseSpaceTypeDeclaration,
} from '@aturi/atproto/spaceLexicon';
import { joinXrpcUrl } from '@aturi/atproto/spaceCredential';
import {
  classifySpaceError,
  collectSpacePages,
  createSpace,
  createSpaceRecord,
  deleteSpace,
  deleteSpaceRecord,
  isCredentialStaleError,
  isScopeMissingError,
  putSpaceMembers,
  putSpaceRecord,
  removeSpaceMembers,
  removeSpaceWriter,
  spaceErrorCode,
  SPACE_POLICY,
  updateSpace,
  type SpaceTransport,
} from '@aturi/atproto/spaceClient';

const AUTHORITY = 'did:plc:x';

function didDoc(partial: Partial<DidDocument>): DidDocument {
  return { id: AUTHORITY, ...partial };
}

/** Shape an error the way the space client's own error reader does. */
function xrpcError(code: string, status = 400): Error {
  const err = new Error(`HTTP ${status} Bad Request for https://pds.example :: {}`);
  Object.assign(err, { status, xrpcError: code });
  return err;
}

describe('extractKemKey', () => {
  // The beta's only per-account space entry: the P-256 key a reader asks the
  // author's PDS to MAC its answers with.
  const atprotoKey = {
    id: '#atproto',
    type: 'Multikey',
    controller: AUTHORITY,
    publicKeyMultibase: 'zAtproto',
  };
  const kemKey = {
    id: '#atproto_kem',
    type: 'Multikey',
    controller: AUTHORITY,
    publicKeyMultibase: 'zKem',
  };

  it('finds the #atproto_kem key', () => {
    expect(extractKemKey(didDoc({ verificationMethod: [atprotoKey, kemKey] }))).toBe('zKem');
  });

  it('matches a fully qualified entry id as well as a bare fragment', () => {
    expect(
      extractKemKey(
        didDoc({ verificationMethod: [{ ...kemKey, id: `${AUTHORITY}#atproto_kem` }] }),
      ),
    ).toBe('zKem');
  });

  it('returns null when the document has none yet, which is normal', () => {
    expect(extractKemKey(didDoc({ verificationMethod: [atprotoKey] }))).toBeNull();
    expect(extractKemKey(didDoc({}))).toBeNull();
  });
});

describe('lexiconAuthorityDomain', () => {
  it('reverses everything but the final NSID segment', () => {
    expect(lexiconAuthorityDomain('com.atmoboards.forum')).toBe('atmoboards.com');
    expect(lexiconAuthorityDomain('app.bsky.feed.post')).toBe('feed.bsky.app');
  });

  it('returns null for a non-NSID', () => {
    expect(lexiconAuthorityDomain('notannsid')).toBeNull();
    expect(lexiconAuthorityDomain('com.example')).toBeNull();
  });
});

describe('parseSpaceTypeDeclaration', () => {
  const doc = {
    lexicon: 1,
    id: 'com.atmoboards.forum',
    defs: {
      main: {
        type: 'space',
        description: 'A discussion forum',
        key: 'any',
        title: 'AtmoBoards Forum',
        'title:lang': { es: 'Foro AtmoBoards' },
        collections: ['com.atmoboards.thread', 'com.atmoboards.reply'],
      },
    },
  };

  it('accepts the worked example from the proposal', () => {
    expect(parseSpaceTypeDeclaration('com.atmoboards.forum', doc)).toEqual({
      nsid: 'com.atmoboards.forum',
      name: 'AtmoBoards Forum',
      key: 'any',
      description: 'A discussion forum',
      nameByLang: { es: 'Foro AtmoBoards' },
      collections: ['com.atmoboards.thread', 'com.atmoboards.reply'],
    });
  });

  it('rejects an ordinary record lexicon sitting at the same NSID', () => {
    const record = { defs: { main: { type: 'record', key: 'tid', record: {} } } };
    expect(parseSpaceTypeDeclaration('com.atmoboards.forum', record)).toBeNull();
  });

  it('requires a key, and falls back to the NSID for a missing title', () => {
    const noTitle = { defs: { main: { type: 'space', key: 'any' } } };
    const noKey = { defs: { main: { type: 'space', title: 'Forum' } } };
    expect(parseSpaceTypeDeclaration('com.atmoboards.forum', noTitle)?.name).toBe(
      'com.atmoboards.forum',
    );
    expect(parseSpaceTypeDeclaration('com.atmoboards.forum', noKey)).toBeNull();
  });

  it('still reads the alpha spelling, name and name:lang', () => {
    const alpha = {
      defs: { main: { type: 'space', key: 'any', name: 'Forum', 'name:lang': { es: 'Foro' } } },
    };
    expect(parseSpaceTypeDeclaration('com.atmoboards.forum', alpha)).toMatchObject({
      name: 'Forum',
      nameByLang: { es: 'Foro' },
    });
  });

  it('tolerates a missing collections list', () => {
    const minimal = { defs: { main: { type: 'space', title: 'Forum', key: 'any' } } };
    expect(parseSpaceTypeDeclaration('com.atmoboards.forum', minimal)).toEqual({
      nsid: 'com.atmoboards.forum',
      name: 'Forum',
      key: 'any',
      collections: [],
    });
  });

  it('returns null for junk', () => {
    expect(parseSpaceTypeDeclaration('com.atmoboards.forum', null)).toBeNull();
    expect(parseSpaceTypeDeclaration('com.atmoboards.forum', 'nope')).toBeNull();
    expect(parseSpaceTypeDeclaration('com.atmoboards.forum', [])).toBeNull();
  });
});

describe('joinXrpcUrl', () => {
  it('preserves a path prefix on the host', () => {
    expect(joinXrpcUrl('https://host.example/pds', 'xrpc/com.atproto.space.listWriters')).toBe(
      'https://host.example/pds/xrpc/com.atproto.space.listWriters',
    );
  });

  it('accepts a leading slash on the path and a trailing slash on the host', () => {
    expect(joinXrpcUrl('https://host.example/', '/xrpc/com.atproto.space.listWriters')).toBe(
      'https://host.example/xrpc/com.atproto.space.listWriters',
    );
  });
});

describe('spaceErrorCode', () => {
  it('pulls the XRPC error name off a thrown space error', () => {
    expect(spaceErrorCode(xrpcError('SpaceDeleted'))).toBe('SpaceDeleted');
    expect(spaceErrorCode(xrpcError('AppNotAuthorized'))).toBe('AppNotAuthorized');
  });

  it('returns null for anything else', () => {
    expect(spaceErrorCode(new Error('boom'))).toBeNull();
    expect(spaceErrorCode(null)).toBeNull();
    expect(spaceErrorCode('SpaceDeleted')).toBeNull();
  });
});

describe('isScopeMissingError', () => {
  it('matches the 403 scope refusal', () => {
    const err = new Error(
      'HTTP 403 Forbidden for https://pds.example :: {"error":"Forbidden","message":"Missing required scope \\"space:*?authority=*&action=read\\""}',
    );
    Object.assign(err, { status: 403 });
    expect(isScopeMissingError(err)).toBe(true);
  });

  it('does not match a 400 lexicon error', () => {
    expect(isScopeMissingError(xrpcError('RepoNotFound'))).toBe(false);
    expect(isScopeMissingError(new Error('Missing required scope'))).toBe(false);
  });
});

describe('classifySpaceError', () => {
  it('maps every declared repo-scoped lexicon error', () => {
    expect(classifySpaceError(xrpcError('SpaceNotFound'))).toEqual({
      kind: 'space-not-found',
    });
    expect(classifySpaceError(xrpcError('RepoNotFound'))).toEqual({
      kind: 'repo-not-found',
    });
    expect(classifySpaceError(xrpcError('RepoTakendown'))).toEqual({
      kind: 'repo-unavailable',
      state: 'takendown',
    });
    expect(classifySpaceError(xrpcError('RepoSuspended'))).toEqual({
      kind: 'repo-unavailable',
      state: 'suspended',
    });
    expect(classifySpaceError(xrpcError('RepoDeactivated'))).toEqual({
      kind: 'repo-unavailable',
      state: 'deactivated',
    });
  });

  it('keeps the three refusals distinguishable without conflating them', () => {
    expect(classifySpaceError(xrpcError('UserNotAuthorized'))).toEqual({
      kind: 'not-authorized',
      reason: 'user',
    });
    expect(classifySpaceError(xrpcError('AppNotAuthorized'))).toEqual({
      kind: 'not-authorized',
      reason: 'app',
    });
    expect(classifySpaceError(xrpcError('NotAuthorized'))).toEqual({
      kind: 'not-authorized',
      reason: 'unknown',
    });
  });

  it('separates a stale credential from a policy verdict', () => {
    expect(isCredentialStaleError(xrpcError('JwtExpired', 401))).toBe(true);
    expect(isCredentialStaleError(xrpcError('InvalidSignature', 401))).toBe(true);
    expect(isCredentialStaleError(xrpcError('NotAuthorized'))).toBe(false);
    expect(classifySpaceError(xrpcError('JwtExpired', 401))).toEqual({
      kind: 'credential-stale',
    });
  });

  it('falls through to `other` with the raw code', () => {
    expect(classifySpaceError(xrpcError('SomethingNew'))).toEqual({
      kind: 'other',
      code: 'SomethingNew',
    });
    expect(classifySpaceError(new Error('network down'))).toEqual({
      kind: 'other',
      code: null,
    });
  });
});

describe('collectSpacePages', () => {
  it('stops on a short page', async () => {
    const pages = [
      { cursor: 'a', items: [1, 2] },
      { cursor: 'b', items: [3] },
    ];
    let calls = 0;
    const result = await collectSpacePages(
      async () => pages[calls++],
      { limit: 2 },
    );
    expect(result).toEqual({ items: [1, 2, 3], complete: true });
    expect(calls).toBe(2);
  });

  it('stops on a short page even when a cursor is still returned', async () => {
    // listMembers hands back the last member's DID as a cursor on every page,
    // short final page included, so a cursor-only loop would never terminate.
    let calls = 0;
    const result = await collectSpacePages(
      async () => {
        calls++;
        return { cursor: 'did:plc:y', items: calls === 1 ? ['a', 'b'] : ['c'] };
      },
      { limit: 2 },
    );
    expect(result).toEqual({ items: ['a', 'b', 'c'], complete: true });
    expect(calls).toBe(2);
  });

  it('reports an incomplete walk once max is reached', async () => {
    const result = await collectSpacePages(
      async () => ({ cursor: 'more', items: [1, 2] }),
      { limit: 2, max: 4 },
    );
    expect(result).toEqual({ items: [1, 2, 1, 2], complete: false });
  });

  it('threads the cursor through to the next page', async () => {
    const seen: (string | undefined)[] = [];
    await collectSpacePages(
      async (cursor) => {
        seen.push(cursor);
        return seen.length < 2 ? { cursor: 'next', items: [1] } : { items: [] };
      },
      { limit: 1 },
    );
    expect(seen).toEqual([undefined, 'next']);
  });
});

describe('space writes', () => {
  /** Records what a write method sends, and answers the way a PDS would. */
  function stubTransport(kind: SpaceTransport['kind'] = 'oauth') {
    const sent: { host: string; path: string; init?: RequestInit }[] = [];
    const transport: SpaceTransport = {
      kind,
      call: async (host, path, _audience, init) => {
        sent.push({ host, path, init });
        return new Response(
          JSON.stringify({ uri: 'at:space/did:plc:me/my.type/self/did:plc:me/c/r', cid: 'bafy' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    };
    return { transport, sent };
  }

  const RECORD = { space: 'at:space/did:plc:auth/my.type/self', repo: 'did:plc:me' };

  it('posts putRecord as JSON with every required field', () => {
    const { transport, sent } = stubTransport();
    return putSpaceRecord(transport, {
      ...RECORD,
      collection: 'my.bulletin.post',
      rkey: '3abc',
      record: { $type: 'my.bulletin.post', text: 'hi' },
    }).then(() => {
      expect(sent).toHaveLength(1);
      expect(sent[0].path).toBe('/xrpc/com.atproto.space.putRecord');
      expect(sent[0].init?.method).toBe('POST');
      expect(JSON.parse(String(sent[0].init?.body))).toEqual({
        space: RECORD.space,
        repo: RECORD.repo,
        collection: 'my.bulletin.post',
        rkey: '3abc',
        record: { $type: 'my.bulletin.post', text: 'hi' },
      });
    });
  });

  it('omits rkey from createRecord when the host should assign one', () => {
    const { transport, sent } = stubTransport();
    return createSpaceRecord(transport, {
      ...RECORD,
      collection: 'my.bulletin.post',
      record: { $type: 'my.bulletin.post' },
    }).then(() => {
      const body = JSON.parse(String(sent[0].init?.body));
      expect('rkey' in body).toBe(false);
    });
  });

  it('sends deleteRecord with the key and nothing else', () => {
    const { transport, sent } = stubTransport();
    return deleteSpaceRecord(transport, {
      ...RECORD,
      collection: 'my.bulletin.post',
      rkey: '3abc',
    }).then(() => {
      expect(sent[0].path).toBe('/xrpc/com.atproto.space.deleteRecord');
      expect(JSON.parse(String(sent[0].init?.body))).toEqual({
        space: RECORD.space,
        repo: RECORD.repo,
        collection: 'my.bulletin.post',
        rkey: '3abc',
      });
    });
  });

  it('refuses a credential transport for every write', () => {
    // A space credential authorizes reading a space; a write is attributed to
    // its author and takes an OAuth token only. Presenting the credential
    // would leak an authority-signed capability to a host for no gain.
    //
    // The refusal is a synchronous throw, not a rejected promise, matching
    // how the read methods assert their transport: it is a caller bug rather
    // than a host verdict, and nothing should have left the browser.
    const { transport, sent } = stubTransport('credential');
    const args = { ...RECORD, collection: 'my.bulletin.post', rkey: '3abc' };
    expect(() => putSpaceRecord(transport, { ...args, record: {} })).toThrow(
      /requires a oauth transport/,
    );
    expect(() => createSpaceRecord(transport, { ...args, record: {} })).toThrow(
      /requires a oauth transport/,
    );
    expect(() => deleteSpaceRecord(transport, args)).toThrow(
      /requires a oauth transport/,
    );
    expect(sent).toHaveLength(0);
  });

  it('throws the XRPC error rather than resolving on a refusal', async () => {
    const transport: SpaceTransport = {
      kind: 'oauth',
      call: async () =>
        new Response(JSON.stringify({ error: 'SpaceNotFound', message: 'nope' }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        }),
    };
    await expect(
      deleteSpaceRecord(transport, {
        ...RECORD,
        collection: 'my.bulletin.post',
        rkey: '3abc',
      }),
    ).rejects.toMatchObject({ xrpcError: 'SpaceNotFound' });
  });
});

describe('space administration', () => {
  const SPACE = 'at:space/did:plc:auth/my.type/self';
  const MEMBER = { $type: SPACE_POLICY.member } as const;

  /**
   * Most of these methods declare no output, and a PDS answers those with a
   * bare 200 — no body and no content type. That is not a detail: reading it as
   * JSON throws on the *success* path, so the stub reproduces it exactly rather
   * than returning an empty object the way the record writes do.
   */
  function stubTransport(
    kind: SpaceTransport['kind'] = 'oauth',
    body: string | null = null,
  ) {
    const sent: { host: string; path: string; init?: RequestInit }[] = [];
    const transport: SpaceTransport = {
      kind,
      call: async (host, path, _audience, init) => {
        sent.push({ host, path, init });
        return new Response(body, {
          status: 200,
          headers: body ? { 'content-type': 'application/json' } : {},
        });
      },
    };
    return { transport, sent };
  }

  it('creates a space with the type, key and policy the caller chose', async () => {
    const { transport, sent } = stubTransport('oauth', JSON.stringify({ space: SPACE }));
    const result = await createSpace(transport, {
      spaceType: 'my.type',
      skey: 'self',
      policy: MEMBER,
    });
    expect(result).toEqual({ space: SPACE });
    expect(sent[0].host).toBe('');
    expect(sent[0].path).toBe('/xrpc/com.atproto.space.createSpace');
    expect(sent[0].init?.method).toBe('POST');
    expect(JSON.parse(String(sent[0].init?.body))).toEqual({
      spaceType: 'my.type',
      skey: 'self',
      policy: MEMBER,
    });
  });

  it('omits skey so the host generates a TID', async () => {
    // Sending an empty string would ask for a space literally keyed "".
    const { transport, sent } = stubTransport('oauth', JSON.stringify({ space: SPACE }));
    await createSpace(transport, { spaceType: 'my.type', policy: MEMBER });
    expect('skey' in JSON.parse(String(sent[0].init?.body))).toBe(false);
  });

  it('sends a personal policy with nothing but its type', async () => {
    const { transport, sent } = stubTransport('oauth', JSON.stringify({ space: SPACE }));
    await createSpace(transport, {
      spaceType: 'my.type',
      skey: 'self',
      policy: { $type: SPACE_POLICY.personal },
    });
    expect(JSON.parse(String(sent[0].init?.body)).policy).toEqual({
      $type: 'com.atproto.personalspace.policy',
    });
  });

  it('resolves the no-output procedures on an empty 200', async () => {
    // The regression this exists for: parsing the empty body as JSON rejects a
    // call that in fact succeeded.
    const { transport } = stubTransport();
    await expect(updateSpace(transport, { space: SPACE, policy: MEMBER })).resolves.toBeUndefined();
    await expect(deleteSpace(transport, { space: SPACE })).resolves.toBeUndefined();
    await expect(
      putSpaceMembers(transport, {
        space: SPACE,
        members: [{ did: 'did:plc:bob', read: true, write: false }],
      }),
    ).resolves.toBeUndefined();
    await expect(
      removeSpaceMembers(transport, { space: SPACE, dids: ['did:plc:bob'] }),
    ).resolves.toBeUndefined();
    await expect(
      removeSpaceWriter(transport, { space: SPACE, repo: 'did:plc:bob' }),
    ).resolves.toBeUndefined();
  });

  it('names each method and sends exactly its fields', async () => {
    const { transport, sent } = stubTransport();
    await updateSpace(transport, { space: SPACE, policy: MEMBER });
    await deleteSpace(transport, { space: SPACE });
    await putSpaceMembers(transport, {
      space: SPACE,
      members: [{ did: 'did:plc:bob', read: true, write: true }],
    });
    await removeSpaceMembers(transport, { space: SPACE, dids: ['did:plc:bob'] });
    expect(sent.map((c) => c.path)).toEqual([
      '/xrpc/com.atproto.space.updateSpace',
      '/xrpc/com.atproto.space.deleteSpace',
      '/xrpc/com.atproto.memberspace.putMembers',
      '/xrpc/com.atproto.memberspace.removeMembers',
    ]);
    expect(sent.map((c) => JSON.parse(String(c.init?.body)))).toEqual([
      { space: SPACE, policy: MEMBER },
      { space: SPACE },
      { space: SPACE, members: [{ did: 'did:plc:bob', read: true, write: true }] },
      { space: SPACE, dids: ['did:plc:bob'] },
    ]);
  });

  it('refuses a credential transport for every administrative method', () => {
    // A space credential is a capability to READ a space, issued by the very
    // authority these methods reconfigure. Presenting it here would offer an
    // authority-signed token to a host that will refuse it anyway.
    const { transport, sent } = stubTransport('credential');
    expect(() => createSpace(transport, { spaceType: 'my.type', policy: MEMBER })).toThrow(
      /requires a oauth transport/,
    );
    expect(() => updateSpace(transport, { space: SPACE, policy: MEMBER })).toThrow(
      /requires a oauth transport/,
    );
    expect(() => deleteSpace(transport, { space: SPACE })).toThrow(/requires a oauth transport/);
    expect(() =>
      putSpaceMembers(transport, { space: SPACE, members: [] }),
    ).toThrow(/requires a oauth transport/);
    expect(() => removeSpaceMembers(transport, { space: SPACE, dids: [] })).toThrow(
      /requires a oauth transport/,
    );
    expect(sent).toHaveLength(0);
  });

  it('throws the XRPC error rather than resolving on a refusal', async () => {
    const transport: SpaceTransport = {
      kind: 'oauth',
      call: async () =>
        new Response(JSON.stringify({ error: 'SpaceAlreadyExists', message: 'taken' }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        }),
    };
    await expect(
      createSpace(transport, { spaceType: 'my.type', skey: 'self', policy: MEMBER }),
    ).rejects.toMatchObject({ xrpcError: 'SpaceAlreadyExists' });
  });
});
