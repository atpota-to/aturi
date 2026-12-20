/**
 * The editable shape of a space's policy.
 *
 * `src/utils/atproto/spacePolicy.ts` is pure — no React, no network — so it
 * sits with the rest of the space client and is reached here through the
 * `@aturi` alias, like every other `src/utils` module this suite covers.
 *
 * The load-bearing assertions are the `unknown` ones. The policy union is
 * open, so an authority may run a policy this build has never heard of, and
 * `updateSpace` replaces the policy wholesale — so a draft layer that degraded
 * an unrecognised policy into the nearest familiar one would let a form opened
 * for a look silently rewrite it.
 */

import { describe, it, expect } from 'vitest';
import {
  DEFAULT_POLICY_DRAFT,
  describeSpaceManageError,
  formatAllowList,
  isValidManagingApp,
  parseAllowList,
  policyChangeDiscardsState,
  policyDraftEquals,
  policyDraftFromPolicy,
  policyDraftToInput,
  type PolicyDraft,
} from '@aturi/atproto/spacePolicy';

const POLICY = {
  personal: 'com.atproto.personalspace.policy',
  member: 'com.atproto.memberspace.policy',
  managed: 'com.atproto.managedspace.policy',
};

const MEMBER_DRAFT: PolicyDraft = {
  kind: 'member',
  publicRead: false,
  publicWrite: false,
  allowedApps: [],
  publishPolicy: false,
  publishMembers: false,
};

/** Shape an error the way the space client's own error reader does. */
function xrpcError(code: string, message?: string): Error {
  const err = new Error(`HTTP 400 Bad Request for https://pds.example :: {}`);
  Object.assign(err, { status: 400, xrpcError: code, xrpcMessage: message });
  return err;
}

describe('policyDraftFromPolicy', () => {
  it('reads the three policies this build knows', () => {
    expect(policyDraftFromPolicy({ $type: POLICY.personal })).toEqual({ kind: 'personal' });
    expect(policyDraftFromPolicy({ $type: POLICY.member })).toEqual(MEMBER_DRAFT);
    expect(
      policyDraftFromPolicy({ $type: POLICY.managed, managingApp: 'did:web:x#forum' }),
    ).toEqual({ kind: 'managed', managingApp: 'did:web:x#forum', publishPolicy: false });
  });

  it('reads every memberspace option, and the allow list in order', () => {
    expect(
      policyDraftFromPolicy({
        $type: POLICY.member,
        publicRead: true,
        publicWrite: true,
        allowedApps: ['https://b/c.json', 'https://a/c.json'],
        publishPolicy: true,
        publishMembers: true,
      }),
    ).toEqual({
      kind: 'member',
      publicRead: true,
      publicWrite: true,
      allowedApps: ['https://b/c.json', 'https://a/c.json'],
      publishPolicy: true,
      publishMembers: true,
    });
  });

  it('keeps an unrecognised policy as itself', () => {
    // Never the nearest familiar option, and never the permissive one.
    expect(policyDraftFromPolicy({ $type: 'com.example.weekdaysOnly.policy' })).toEqual({
      kind: 'unknown',
      type: 'com.example.weekdaysOnly.policy',
    });
    expect(policyDraftFromPolicy(null)).toEqual({ kind: 'unknown', type: '' });
  });

  it('starts a new space as a closed member list', () => {
    expect(DEFAULT_POLICY_DRAFT).toEqual(MEMBER_DRAFT);
  });
});

describe('policyDraftToInput', () => {
  it('omits defaults, so an untouched policy serializes the way the host stores it', () => {
    expect(policyDraftToInput(MEMBER_DRAFT)).toEqual({ $type: POLICY.member });
    expect(policyDraftToInput({ kind: 'personal' })).toEqual({ $type: POLICY.personal });
  });

  it('sends each option that is on', () => {
    expect(
      policyDraftToInput({ ...MEMBER_DRAFT, publicRead: true, allowedApps: ['https://a/c.json'] }),
    ).toEqual({ $type: POLICY.member, publicRead: true, allowedApps: ['https://a/c.json'] });
    expect(
      policyDraftToInput({ kind: 'managed', managingApp: ' did:web:x#forum ', publishPolicy: true }),
    ).toEqual({ $type: POLICY.managed, managingApp: 'did:web:x#forum', publishPolicy: true });
  });

  it('refuses to send an unknown policy back', () => {
    expect(policyDraftToInput({ kind: 'unknown', type: 'com.example.x.policy' })).toBeNull();
  });

  it('refuses a managing app that is not a DID', () => {
    expect(
      policyDraftToInput({ kind: 'managed', managingApp: 'forum.example', publishPolicy: false }),
    ).toBeNull();
    expect(
      policyDraftToInput({ kind: 'managed', managingApp: '', publishPolicy: false }),
    ).toBeNull();
  });
});

describe('isValidManagingApp', () => {
  it('accepts a DID with or without a service fragment', () => {
    expect(isValidManagingApp('did:web:forum.example')).toBe(true);
    expect(isValidManagingApp('did:web:forum.example#atproto_forum')).toBe(true);
    expect(isValidManagingApp('  did:plc:abc123  ')).toBe(true);
  });

  it('rejects a handle, a bare fragment, and a trailing hash', () => {
    expect(isValidManagingApp('forum.example')).toBe(false);
    expect(isValidManagingApp('#atproto_forum')).toBe(false);
    expect(isValidManagingApp('did:web:forum.example#')).toBe(false);
    expect(isValidManagingApp('')).toBe(false);
  });
});

describe('parseAllowList', () => {
  it('splits on newlines, not commas', () => {
    // An OAuth client id is a URL, and a URL may legitimately contain a comma.
    expect(parseAllowList('https://a/x.json?q=1,2\nhttps://b/y.json')).toEqual([
      'https://a/x.json?q=1,2',
      'https://b/y.json',
    ]);
  });

  it('drops blank lines and surrounding whitespace', () => {
    expect(parseAllowList('  https://a/x.json  \n\n\n  ')).toEqual(['https://a/x.json']);
  });

  it('round-trips through the formatter', () => {
    const ids = ['https://a/x.json', 'https://b/y.json'];
    expect(parseAllowList(formatAllowList(ids))).toEqual(ids);
  });
});

describe('draft equality', () => {
  it('ignores whitespace around a managing app', () => {
    expect(
      policyDraftEquals(
        { kind: 'managed', managingApp: 'did:web:x ', publishPolicy: false },
        { kind: 'managed', managingApp: 'did:web:x', publishPolicy: false },
      ),
    ).toBe(true);
  });

  it('separates policies that differ in kind or in any option', () => {
    expect(policyDraftEquals({ kind: 'personal' }, MEMBER_DRAFT)).toBe(false);
    expect(policyDraftEquals(MEMBER_DRAFT, { ...MEMBER_DRAFT, publicRead: true })).toBe(false);
    expect(
      policyDraftEquals(
        { ...MEMBER_DRAFT, allowedApps: ['a', 'b'] },
        { ...MEMBER_DRAFT, allowedApps: ['b', 'a'] },
      ),
    ).toBe(false);
    expect(
      policyDraftEquals({ kind: 'unknown', type: 'a' }, { kind: 'unknown', type: 'b' }),
    ).toBe(false);
  });

  it('is what keeps an unchanged policy out of the request', () => {
    // The property the manage form relies on: an untouched unknown policy
    // compares equal to itself, so Save stays disabled and it is never
    // replaced by a guess.
    const unknown = { kind: 'unknown' as const, type: 'com.example.x.policy' };
    expect(policyDraftEquals(unknown, unknown)).toBe(true);
  });
});

describe('policyChangeDiscardsState', () => {
  it('warns only when leaving a member list', () => {
    expect(policyChangeDiscardsState(MEMBER_DRAFT, { kind: 'personal' })).toBe(true);
    expect(policyChangeDiscardsState(MEMBER_DRAFT, { ...MEMBER_DRAFT, publicRead: true })).toBe(
      false,
    );
    expect(policyChangeDiscardsState({ kind: 'personal' }, MEMBER_DRAFT)).toBe(false);
  });
});

describe('describeSpaceManageError', () => {
  it('explains a taken space key without naming the error code', () => {
    const out = describeSpaceManageError(xrpcError('SpaceAlreadyExists'));
    expect(out).toMatch(/already have a space/i);
    expect(out).not.toContain('SpaceAlreadyExists');
  });

  it('separates the refusals a different remedy applies to', () => {
    expect(describeSpaceManageError(xrpcError('UnsupportedPolicy'))).toMatch(
      /does not implement that policy/i,
    );
    expect(describeSpaceManageError(xrpcError('NotAuthorized'))).toMatch(/signed in as/i);
    expect(describeSpaceManageError(xrpcError('SpaceNotFound'))).toMatch(/no space at this address/i);
    expect(describeSpaceManageError(xrpcError('PolicyMismatch'))).toMatch(/member list/i);
  });

  it('prefers the host’s own sentence over the diagnostic line', () => {
    // `Error.message` is built for a console — status, URL, first 200 bytes of
    // the body — so a host that wrote a sentence for a person wins.
    expect(
      describeSpaceManageError(xrpcError('InvalidRequest', 'Not a valid record key')),
    ).toBe('Not a valid record key');
    expect(
      describeSpaceManageError(xrpcError('SomethingNew', 'The space is on fire')),
    ).toBe('The space is on fire');
  });

  it('passes a message through when it cannot place the failure', () => {
    // A resolver failure reaches here too, and its own message is the useful
    // half when a handle was the thing that was wrong.
    expect(describeSpaceManageError(new Error('Could not resolve alice.example'))).toBe(
      'Could not resolve alice.example',
    );
    // No sentence from the host: the diagnostic line is better than nothing.
    expect(describeSpaceManageError(xrpcError('InvalidRequest'))).toMatch(/HTTP 400/);
  });
});
