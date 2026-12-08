'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Settings2, Trash2 } from 'lucide-react';
import {
  createSpace,
  deleteSpace,
  updateSpace,
  type SpacePolicy,
  type SpaceTransport,
} from '@/utils/atproto/spaceClient';
import SpaceConfigFields from './SpaceConfigFields';
import SpaceDialog, { DialogButton } from './SpaceDialog';
import {
  DEFAULT_POLICY_DRAFT,
  describeSpaceManageError,
  policyChangeDiscardsState,
  policyDraftEquals,
  policyDraftFromPolicy,
  policyDraftToInput,
  type PolicyDraft,
} from '@/utils/atproto/spacePolicy';

/**
 * The three things a space's authority can do to the space itself: change its
 * policy, create a space at an address that doesn't have one yet, and delete
 * it.
 *
 * Every one of these is rendered by <ConfigSection>, which already knows
 * whether the visitor is the authority and holds the OAuth transport these
 * methods require. Nothing here re-derives either: a component that decided for
 * itself whether to show a delete button would be a second answer to a question
 * the page has already answered once.
 */

/** Change an existing space's policy. */
export function ManageSpaceButton({
  space,
  transport,
  policy: storedPolicy,
  onUpdated,
}: {
  space: string;
  transport: SpaceTransport;
  policy: SpacePolicy;
  onUpdated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [policy, setPolicy] = useState<PolicyDraft>(() => policyDraftFromPolicy(storedPolicy));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Seeded from the stored policy every time the form is opened rather than
  // once at mount: an update that succeeded, or another session's, has to be
  // what the next open starts from. `updateSpace` replaces the policy
  // wholesale, so a stale draft would be submitted back over it.
  function openForm() {
    setPolicy(policyDraftFromPolicy(storedPolicy));
    setError(null);
    setOpen(true);
  }

  const close = useCallback(() => {
    setOpen(false);
    setError(null);
  }, []);

  const current = policyDraftFromPolicy(storedPolicy);
  const changed = !policyDraftEquals(policy, current);
  const input = changed ? policyDraftToInput(policy) : null;
  // A changed policy that won't convert is an incomplete one (a managing app
  // with no DID), so it blocks the save rather than being dropped from it.
  const submittable = changed && input !== null;
  const discards = changed && policyChangeDiscardsState(current, policy);

  async function submit() {
    if (!input) return;
    setBusy(true);
    setError(null);
    try {
      await updateSpace(transport, { space, policy: input });
      setOpen(false);
      setBusy(false);
      onUpdated();
    } catch (err) {
      setError(describeSpaceManageError(err));
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" onClick={openForm} className="fx-btn fx-btn-sm">
        <Settings2 size={13} /> Manage
      </button>

      <SpaceDialog
        open={open}
        onClose={close}
        busy={busy}
        title="Manage space"
        description="Changes apply to future credential requests. A credential already issued stays valid until it expires."
        error={error}
        footer={
          <>
            <DialogButton tone="quiet" onClick={close} disabled={busy}>
              Cancel
            </DialogButton>
            <DialogButton onClick={submit} disabled={!submittable || busy} busy={busy}>
              {busy ? 'Saving…' : 'Save'}
            </DialogButton>
          </>
        }
      >
        <SpaceConfigFields
          policy={policy}
          onPolicyChange={setPolicy}
          allowPersonal={current.kind === 'personal'}
          disabled={busy}
        />
        {discards && (
          <p className="fx-sp-dialog-note fx-sp-dialog-warn">
            Leaving the member list discards it. Switching back later starts an
            empty list.
          </p>
        )}
      </SpaceDialog>
    </>
  );
}

/**
 * Create a space at the address being viewed.
 *
 * In the beta a space has to exist before anything can be written to it, so
 * an address with no space is simply empty. For its would-be authority that is
 * a thing to offer, not an error to report: the type and key are already in the
 * address, and only the policy needs choosing.
 */
export function CreateSpaceHereButton({
  spaceType,
  skey,
  transport,
  onCreated,
}: {
  spaceType: string;
  skey: string;
  transport: SpaceTransport;
  onCreated: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [policy, setPolicy] = useState<PolicyDraft>(DEFAULT_POLICY_DRAFT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    setError(null);
  }, []);

  const input = policyDraftToInput(policy);

  async function submit() {
    if (!input) return;
    setBusy(true);
    setError(null);
    try {
      await createSpace(transport, { spaceType, skey, policy: input });
      setOpen(false);
      setBusy(false);
      onCreated();
    } catch (err) {
      setError(describeSpaceManageError(err));
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="fx-btn fx-btn-sm">
        <Settings2 size={13} /> Create this space
      </button>

      <SpaceDialog
        open={open}
        onClose={close}
        busy={busy}
        title="Create this space"
        description="Your server will host a new space at this address, with you as its authority."
        error={error}
        footer={
          <>
            <DialogButton tone="quiet" onClick={close} disabled={busy}>
              Cancel
            </DialogButton>
            <DialogButton onClick={submit} disabled={input === null || busy} busy={busy}>
              {busy ? 'Creating…' : 'Create'}
            </DialogButton>
          </>
        }
      >
        <SpaceConfigFields policy={policy} onPolicyChange={setPolicy} disabled={busy} />
      </SpaceDialog>
    </>
  );
}

/**
 * Delete the space, behind a confirmation that says what that costs.
 *
 * The asymmetry is the part worth confirming and is stated in the dialog: the
 * authority's own repo in the space goes with it, because the space host and
 * that repo's host are the same PDS, while every other member's repo lives on
 * their own PDS and is not erased. So this ends the space and loses your half
 * of it, and leaves everyone else's writing on their own servers.
 */
export function DeleteSpaceButton({
  space,
  transport,
  /** Where to send the visitor once the space no longer exists. */
  returnPath,
}: {
  space: string;
  transport: SpaceTransport;
  returnPath: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    setError(null);
  }, []);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await deleteSpace(transport, { space });
      setOpen(false);
      // Not `setBusy(false)`: this page is about to be replaced, and the space
      // it was reading no longer exists. Leaving the dialog idle-but-open for
      // a frame would offer a second delete of nothing.
      router.push(returnPath);
    } catch (err) {
      setError(describeSpaceManageError(err));
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fx-btn fx-btn-sm fx-btn-danger"
      >
        <Trash2 size={13} /> Delete
      </button>

      <SpaceDialog
        open={open}
        onClose={close}
        busy={busy}
        title="Delete this space?"
        error={error}
        footer={
          <>
            <DialogButton tone="quiet" onClick={close} disabled={busy}>
              Cancel
            </DialogButton>
            <DialogButton tone="danger" onClick={submit} disabled={busy} busy={busy}>
              {busy ? 'Deleting…' : 'Delete space'}
            </DialogButton>
          </>
        }
      >
        <p className="fx-sp-dialog-note">
          Every read and write against{' '}
          <code>
            {space}
          </code>{' '}
          fails afterwards. This can’t be undone.
        </p>
        <p className="fx-sp-dialog-note">
          Your own records in the space are deleted with it. Other members’
          records stay on their own servers.
        </p>
      </SpaceDialog>
    </>
  );
}
