'use client';

import { useCallback, useId, useState } from 'react';
import { UserMinus, UserPlus } from 'lucide-react';
import HandleTypeaheadInput from '@/components/oauth/HandleTypeaheadInput';
import { resolveIdentifier } from '@/utils/atproto/identity';
import { isValidDid } from '@/utils/atproto/spaceUri';
import { shortDid } from '@/utils/atproto/urls';
import {
  putSpaceMembers,
  removeSpaceMembers,
  SPACE_POLICY,
  type SpacePolicy,
  type SpaceTransport,
} from '@/utils/atproto/spaceClient';
import SpaceDialog, { DialogButton, DialogField } from './SpaceDialog';
import { describeSpaceManageError } from '@/utils/atproto/spacePolicy';

/**
 * Adding and removing members, for the authority and nobody else.
 *
 * Two things about the member list shape everything here, and both are said on
 * screen rather than assumed:
 *
 *   - **It exists only under the memberspace policy.** A personal space admits
 *     nobody else and a managed one asks its app, and the member methods
 *     refuse both with `PolicyMismatch`. The controls are only offered beside
 *     a memberspace's own list.
 *   - **Read and write are separate.** Each member carries both flags. Under
 *     `publicRead` everyone can already read, so the read flag matters only
 *     when the space isn't public, and the same goes for writing.
 *   - **It is a permission, not an invitation.** Nobody is notified, nothing
 *     appears in the new member's repo, and their permissioned repo is created
 *     by their own server the first time they write. Removing someone works the
 *     same way in reverse: it governs future credential mints, leaves any
 *     credential already issued valid until it expires, and does not touch what
 *     they have already written.
 */

/** Whether this space's policy keeps a member list at all. */
export function policyUsesMemberList(policy: SpacePolicy | null): boolean {
  return policy?.$type === SPACE_POLICY.member;
}

export function AddMemberButton({
  space,
  transport,
  onAdded,
}: {
  space: string;
  transport: SpaceTransport;
  onAdded: () => void;
}) {
  const inputId = useId();
  const writeId = useId();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [canWrite, setCanWrite] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    setError(null);
  }, []);

  const trimmed = input.trim().replace(/^@/, '');

  async function submit() {
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      // A DID is taken as given; anything else is resolved first, because
      // the member list takes a DID and a handle can be re-pointed at another
      // account. Storing what someone typed would make membership follow the
      // name rather than the person.
      const did = isValidDid(trimmed) ? trimmed : (await resolveIdentifier(trimmed)).did;
      await putSpaceMembers(transport, {
        space,
        members: [{ did, read: true, write: canWrite }],
      });
      setInput('');
      setOpen(false);
      setBusy(false);
      onAdded();
    } catch (err) {
      // A resolver failure and a host refusal both land here. The resolver's
      // own message ("Could not resolve …") passes through unchanged, which is
      // the more useful half when a handle is the thing that was wrong.
      setError(describeSpaceManageError(err));
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="fx-btn fx-btn-sm">
        <UserPlus size={13} /> Add
      </button>

      <SpaceDialog
        open={open}
        onClose={close}
        busy={busy}
        title="Add member"
        description="Nobody is notified, and their repository appears once they write."
        error={error}
        onSubmit={submit}
        hasPopover
        footer={
          <>
            <DialogButton tone="quiet" onClick={close} disabled={busy}>
              Cancel
            </DialogButton>
            <DialogButton type="submit" disabled={!trimmed || busy} busy={busy}>
              {busy ? 'Adding…' : 'Add'}
            </DialogButton>
          </>
        }
      >
        <DialogField label="Handle or DID" htmlFor={inputId}>
          <HandleTypeaheadInput
            id={inputId}
            value={input}
            onChange={setInput}
            placeholder="alice.example.com"
            disabled={busy}
            listLabel="Matching accounts"
            inputStyle={{
              width: '100%',
              height: '36px',
              boxSizing: 'border-box',
              padding: '0 10px',
              background: 'var(--bg-secondary)',
              border: '1px solid var(--border-strong)',
              borderRadius: 'var(--radius-control)',
              color: 'var(--text-primary)',
              fontFamily: 'var(--font-mono)',
              fontSize: '13px',
              outline: 'none',
            }}
          />
        </DialogField>

        <div className="fx-sp-dialog-field">
          <label className="fx-sp-dialog-check" htmlFor={writeId}>
            <input
              id={writeId}
              type="checkbox"
              checked={canWrite}
              disabled={busy}
              onChange={(e) => setCanWrite(e.target.checked)}
            />
            <span>Can write</span>
          </label>
          <p className="fx-sp-dialog-note">
            Members can always read. Untick to add someone as read-only.
          </p>
        </div>
      </SpaceDialog>
    </>
  );
}

export function RemoveMemberButton({
  space,
  did,
  handle,
  transport,
  onRemoved,
}: {
  space: string;
  did: string;
  handle: string | null;
  transport: SpaceTransport;
  onRemoved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = handle ? `@${handle}` : shortDid(did);

  const close = useCallback(() => {
    setOpen(false);
    setError(null);
  }, []);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await removeSpaceMembers(transport, { space, dids: [did] });
      setOpen(false);
      setBusy(false);
      onRemoved();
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
        aria-label={`Remove ${label} from this space`}
        title={`Remove ${label}`}
        className="fx-btn fx-btn-sm fx-btn-quiet fx-sp-icon-btn"
      >
        <UserMinus size={13} />
      </button>

      <SpaceDialog
        open={open}
        onClose={close}
        busy={busy}
        title={`Remove ${label}?`}
        error={error}
        footer={
          <>
            <DialogButton tone="quiet" onClick={close} disabled={busy}>
              Cancel
            </DialogButton>
            <DialogButton tone="danger" onClick={submit} disabled={busy} busy={busy}>
              {busy ? 'Removing…' : 'Remove'}
            </DialogButton>
          </>
        }
      >
        <p className="fx-sp-dialog-note">
          They can’t get a new credential. One already issued keeps working until
          it expires, and their records stay in their own repository.
        </p>
        <p className="fx-sp-dialog-note fx-sp-mono">
          {did}
        </p>
      </SpaceDialog>
    </>
  );
}
