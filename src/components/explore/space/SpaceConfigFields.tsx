'use client';

import { useId } from 'react';
import { DialogField } from './SpaceDialog';
import {
  formatAllowList,
  isValidManagingApp,
  parseAllowList,
  type PolicyDraft,
} from '@/utils/atproto/spacePolicy';

/**
 * A space's policy, as one picker and the options that go with it. Shared by
 * the create form and the manage form so a space cannot be describable one way
 * when it is made and another way afterwards.
 *
 * The policy union is open, so a policy this build doesn't recognise gets an
 * option of its own rather than being folded into the nearest familiar one. It
 * is selectable (that is how someone leaves it) but choosing anything else is a
 * replacement, not an edit, and the note under the picker says so. See
 * `spacePolicy.ts` for why the alternative is worse than an ugly dropdown.
 *
 * `allowPersonal` is off for the manage form when the space isn't already
 * personal: switching an existing shared space to personal would discard its
 * member list, which the save step warns about, but a personal space is also
 * usually created for one purpose and named for it. Offering it at creation is
 * enough.
 */
export default function SpaceConfigFields({
  policy,
  onPolicyChange,
  allowPersonal = true,
  disabled,
}: {
  policy: PolicyDraft;
  onPolicyChange: (next: PolicyDraft) => void;
  allowPersonal?: boolean;
  disabled?: boolean;
}) {
  const policyId = useId();
  const policyHintId = useId();
  const managingAppId = useId();
  const managingAppHintId = useId();
  const allowedId = useId();
  const allowedHintId = useId();

  const managingAppInvalid =
    policy.kind === 'managed' &&
    policy.managingApp.trim().length > 0 &&
    !isValidManagingApp(policy.managingApp);

  return (
    <>
      <DialogField
        label="Who has access"
        htmlFor={policyId}
        hintId={policyHintId}
        hint={POLICY_HINTS[policy.kind]}
      >
        <select
          id={policyId}
          className="explore-input"
          aria-describedby={policyHintId}
          disabled={disabled}
          value={policy.kind}
          onChange={(e) => {
            const kind = e.target.value as PolicyDraft['kind'];
            if (kind === 'member') {
              onPolicyChange({
                kind: 'member',
                publicRead: false,
                publicWrite: false,
                allowedApps: [],
                publishPolicy: false,
                publishMembers: false,
              });
            } else if (kind === 'managed') {
              onPolicyChange({ kind: 'managed', managingApp: '', publishPolicy: false });
            } else if (kind === 'personal') {
              onPolicyChange({ kind: 'personal' });
            }
          }}
        >
          <option value="member">Member list</option>
          {(allowPersonal || policy.kind === 'personal') && (
            <option value="personal">Only me</option>
          )}
          <option value="managed">An application decides</option>
          {policy.kind === 'unknown' && (
            <option value="unknown">
              {policy.type ? `Unrecognised (${policy.type})` : 'Unrecognised'}
            </option>
          )}
        </select>
      </DialogField>

      {policy.kind === 'member' && (
        <>
          <Check
            label="Anyone can read"
            hint="Without this, only members you give read access to."
            checked={policy.publicRead}
            disabled={disabled}
            onChange={(publicRead) => onPolicyChange({ ...policy, publicRead })}
          />
          <Check
            label="Anyone can write"
            hint="Any account’s writes are tracked, except members you’ve given read-only access."
            checked={policy.publicWrite}
            disabled={disabled}
            onChange={(publicWrite) => onPolicyChange({ ...policy, publicWrite })}
          />
          <Check
            label="Publish the member list in the space"
            hint="Readers of the space can see who is a member."
            checked={policy.publishMembers}
            disabled={disabled}
            onChange={(publishMembers) => onPolicyChange({ ...policy, publishMembers })}
          />
          <Check
            label="Publish this policy in the space"
            hint="Readers of the space can see these rules."
            checked={policy.publishPolicy}
            disabled={disabled}
            onChange={(publishPolicy) => onPolicyChange({ ...policy, publishPolicy })}
          />
          <DialogField
            label="Only these applications may read (optional)"
            htmlFor={allowedId}
            hintId={allowedHintId}
            hint="One OAuth client ID per line. Leave empty to allow any application a member signs into. An allow list that doesn’t name aturi.to stops this explorer reading the space; you can still administer it here."
          >
            <textarea
              id={allowedId}
              className="explore-input explore-textarea"
              aria-describedby={allowedHintId}
              disabled={disabled}
              rows={3}
              placeholder="https://example.com/client-metadata.json"
              value={formatAllowList(policy.allowedApps)}
              onChange={(e) =>
                onPolicyChange({ ...policy, allowedApps: parseAllowList(e.target.value) })
              }
            />
          </DialogField>
        </>
      )}

      {policy.kind === 'managed' && (
        <>
          <DialogField
            label="Managing application"
            htmlFor={managingAppId}
            hintId={managingAppHintId}
            hint={
              managingAppInvalid
                ? 'Not a DID. Use a DID, optionally with a service fragment: did:web:example.com#forum.'
                : 'A DID, optionally with a service fragment: did:web:example.com#forum.'
            }
          >
            <input
              id={managingAppId}
              className="explore-input fx-sp-mono"
              aria-describedby={managingAppHintId}
              aria-invalid={managingAppInvalid || undefined}
              disabled={disabled}
              placeholder="did:web:example.com#forum"
              value={policy.managingApp}
              onChange={(e) => onPolicyChange({ ...policy, managingApp: e.target.value })}
            />
          </DialogField>
          <Check
            label="Publish this policy in the space"
            hint="Readers of the space can see which application decides."
            checked={policy.publishPolicy}
            disabled={disabled}
            onChange={(publishPolicy) => onPolicyChange({ ...policy, publishPolicy })}
          />
        </>
      )}

      {policy.kind === 'unknown' && (
        <p className="fx-sp-dialog-note fx-sp-dialog-warn">
          This space has a policy this build doesn’t recognise. It stays as is
          unless you change it, and changing it replaces the whole policy.
        </p>
      )}
    </>
  );
}

function Check({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  const hintId = useId();
  return (
    <div className="fx-sp-dialog-field">
      <label className="fx-sp-dialog-check">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-describedby={hintId}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>{label}</span>
      </label>
      <p id={hintId} className="fx-sp-dialog-note">
        {hint}
      </p>
    </div>
  );
}

const POLICY_HINTS: Record<PolicyDraft['kind'], string> = {
  member: 'You keep a list of members, each with read access, write access, or both.',
  personal: 'Nobody but you can read or write it, and it can’t have members.',
  managed: 'Your server asks the application named below about each account.',
  unknown: 'Whatever this policy is, this build makes no assumption about what it allows.',
};
