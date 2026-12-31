/**
 * The editable shape of a space's policy, and the copy for the ways a host
 * refuses to change it. Pure — no React, no network — which is why it lives
 * here rather than beside the forms that use it: `spaceClient.ts` states what a
 * policy is on the wire, and this states what it is while somebody is editing
 * it.
 *
 * A policy is one open union on the wire and one form on screen, and the gap
 * between those is the whole reason this module exists:
 *
 *   - **An unknown policy must survive being looked at.** A host may run a
 *     policy this build has never heard of. Reading one and rendering the
 *     nearest familiar option would let a form opened for a look quietly
 *     rewrite it — `updateSpace` replaces the policy wholesale, and switching
 *     its type discards the old policy's state, member list included. `unknown`
 *     is therefore a first-class variant here, and a form holding one is
 *     expected to refuse to submit it.
 *   - **A variant with a payload is invalid until it has one.** A managing app
 *     is chosen from a dropdown before its service id is typed, so the draft
 *     passes through a state the lexicon would reject. Converting to the wire
 *     type is where that is caught.
 */

import { isValidDid } from './spaceUri';
import {
  SPACE_POLICY,
  spaceErrorCode,
  spaceErrorMessage,
  type SpacePolicy,
  type SpacePolicyInput,
} from './spaceClient';

/* ------------------------------------------------------------------ drafts */

export type PolicyDraft =
  | { kind: 'personal' }
  | {
      kind: 'member';
      publicRead: boolean;
      publicWrite: boolean;
      /** Empty means any app the member authorized may read. */
      allowedApps: string[];
      publishPolicy: boolean;
      publishMembers: boolean;
    }
  | { kind: 'managed'; managingApp: string; publishPolicy: boolean }
  | { kind: 'unknown'; type: string };

/**
 * What a new space starts as. A member list with nothing public is the default
 * because it is the only option that is both enforceable by the host alone and
 * closed while still being a shared space: a personal space admits nobody else
 * at all, and a managed one needs a service that answers access checks to exist
 * first.
 */
export const DEFAULT_POLICY_DRAFT: PolicyDraft = {
  kind: 'member',
  publicRead: false,
  publicWrite: false,
  allowedApps: [],
  publishPolicy: false,
  publishMembers: false,
};

export function policyDraftFromPolicy(policy: SpacePolicy | null | undefined): PolicyDraft {
  switch (policy?.$type) {
    case SPACE_POLICY.personal:
      return { kind: 'personal' };
    case SPACE_POLICY.member:
      return {
        kind: 'member',
        publicRead: policy.publicRead === true,
        publicWrite: policy.publicWrite === true,
        allowedApps: Array.isArray(policy.allowedApps) ? policy.allowedApps : [],
        publishPolicy: policy.publishPolicy === true,
        publishMembers: policy.publishMembers === true,
      };
    case SPACE_POLICY.managed:
      return {
        kind: 'managed',
        managingApp: policy.managingApp ?? '',
        publishPolicy: policy.publishPolicy === true,
      };
    default:
      return { kind: 'unknown', type: policy?.$type ?? '' };
  }
}

/**
 * A managing app is "a DID with a service fragment", e.g.
 * `did:web:forum.example.com#atproto_forum`. Only the DID half is checked: the
 * fragment names a service entry in that DID's document, which is the host's
 * business to resolve and not something this app can validate from here.
 */
export function isValidManagingApp(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  const hash = trimmed.indexOf('#');
  const did = hash === -1 ? trimmed : trimmed.slice(0, hash);
  // A trailing `#` names no service, so it is a typo rather than "no fragment".
  if (hash !== -1 && trimmed.length === hash + 1) return false;
  return isValidDid(did);
}

/**
 * Client ids one per line. Split on newlines rather than commas because an
 * OAuth client id is a URL, and a URL may legitimately contain a comma.
 */
export function parseAllowList(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function formatAllowList(allowed: string[]): string {
  return allowed.join('\n');
}

/**
 * The wire union, or null when the draft is one the lexicon would reject.
 * Defaults are omitted rather than sent as `false`, so a policy that was never
 * touched serializes the way the host stores it.
 */
export function policyDraftToInput(draft: PolicyDraft): SpacePolicyInput | null {
  switch (draft.kind) {
    case 'personal':
      return { $type: SPACE_POLICY.personal };
    case 'member':
      return {
        $type: SPACE_POLICY.member,
        ...(draft.publicRead ? { publicRead: true } : {}),
        ...(draft.publicWrite ? { publicWrite: true } : {}),
        ...(draft.allowedApps.length > 0 ? { allowedApps: draft.allowedApps } : {}),
        ...(draft.publishPolicy ? { publishPolicy: true } : {}),
        ...(draft.publishMembers ? { publishMembers: true } : {}),
      };
    case 'managed':
      return isValidManagingApp(draft.managingApp)
        ? {
            $type: SPACE_POLICY.managed,
            managingApp: draft.managingApp.trim(),
            ...(draft.publishPolicy ? { publishPolicy: true } : {}),
          }
        : null;
    default:
      return null;
  }
}

/** Whether a draft still says what the space already says. */
export function policyDraftEquals(a: PolicyDraft, b: PolicyDraft): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'member' && b.kind === 'member') {
    return (
      a.publicRead === b.publicRead &&
      a.publicWrite === b.publicWrite &&
      a.publishPolicy === b.publishPolicy &&
      a.publishMembers === b.publishMembers &&
      a.allowedApps.length === b.allowedApps.length &&
      a.allowedApps.every((v, i) => v === b.allowedApps[i])
    );
  }
  if (a.kind === 'managed' && b.kind === 'managed') {
    return a.managingApp.trim() === b.managingApp.trim() && a.publishPolicy === b.publishPolicy;
  }
  if (a.kind === 'unknown' && b.kind === 'unknown') return a.type === b.type;
  return true;
}

/**
 * Whether saving `next` over `current` discards state the host holds for the
 * current policy. Changing the policy's type does — a memberspace's member list
 * is dropped, and switching back does not restore it — so a form should say so
 * before it submits.
 */
export function policyChangeDiscardsState(current: PolicyDraft, next: PolicyDraft): boolean {
  return current.kind === 'member' && next.kind !== 'member';
}

/* ------------------------------------------------------------------ errors */

/**
 * Plain text for an administrative refusal.
 *
 * These are separate from `classifySpaceError`, which reduces the *read* errors
 * to the cases a reader distinguishes. An administrator's failures are a
 * different set with different remedies — a key that is taken, a policy the
 * host won't store — and collapsing them into "couldn't read this" would tell
 * someone their own space is unreachable when what actually happened is that
 * they picked a name twice.
 */
export function describeSpaceManageError(err: unknown): string {
  switch (spaceErrorCode(err)) {
    case 'SpaceAlreadyExists':
      return 'You already have a space with this type and key. Pick a different key, or leave it blank to have your server generate one.';
    case 'SpaceNotFound':
      return 'Your server has no space at this address.';
    case 'NotAuthorized':
      return 'Only the account a space is anchored on can administer it, and this session is signed in as somebody else.';
    case 'UnsupportedPolicy':
      return 'Your server does not implement that policy, so it refused to store it rather than keep a rule it cannot enforce.';
    case 'PolicyMismatch':
      return 'This space is not governed by a member list, so it has no members to change.';
    case 'InvalidRequest':
      return spaceErrorMessage(err) ?? 'Your server rejected the request.';
    default:
      return spaceErrorMessage(err) ?? String(err);
  }
}
