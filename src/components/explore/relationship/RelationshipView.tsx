'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { Plus, X } from 'lucide-react';
import HandleTypeaheadInput from '@/components/oauth/HandleTypeaheadInput';
import { MAX_ACCOUNTS, pairsOf } from '@/lib/relationship';
import { resolveIdentifier } from '@/utils/atproto/identity';
import { Avatar, nameOf } from '../graph/shared';
import { AccountDetail, PairLists, PairSummary, PairTable, useNames } from './PairDetail';
import RelationshipMap, { type RelSelection } from './RelationshipMap';
import { pairView, useRelationships, type RelationshipData } from './useRelationships';

/**
 * How a set of accounts relate, in one view: the accounts across the top,
 * a map of what passes between them, a table of every pair once there are
 * three or more, and the pair or account picked: at a glance beside the
 * map, and one act or account at a time under it. The
 * full-screen explorer (RelationshipExplorer) and the Relationships tool
 * both draw this; the explorer gives it the whole screen.
 *
 * Accounts are added and removed here (`onChange`); the owner keeps the
 * list, in the address, so a link reopens the same comparison.
 */
export default function RelationshipView({
  dids,
  onChange,
}: {
  dids: readonly string[];
  onChange: (dids: string[]) => void;
}) {
  const data = useRelationships(dids);
  const pairs = useMemo(() => pairsOf(dids).map(([a, b]) => pairView(data, a, b)), [data, dids]);
  const [picked, setPicked] = useState<RelSelection | null>(null);

  // What the side shows: the pick while it still names accounts in the
  // set, otherwise the first pair (the visitor and the account they came
  // from, when opened from an account card).
  const valid =
    picked &&
    (picked.kind === 'account' ? dids.includes(picked.did) : dids.includes(picked.a) && dids.includes(picked.b));
  const selected: RelSelection | null = valid
    ? picked
    : pairs[0]
      ? { kind: 'pair', a: pairs[0].a, b: pairs[0].b }
      : dids[0]
        ? { kind: 'account', did: dids[0] }
        : null;
  const pair = selected?.kind === 'pair' ? pairs.find((p) => p.a === selected.a && p.b === selected.b) : undefined;

  const canAdd = dids.length < MAX_ACCOUNTS;
  const add = (did: string) => {
    if (!dids.includes(did) && canAdd) onChange([...dids, did]);
  };
  const remove = (did: string) => onChange(dids.filter((d) => d !== did));

  return (
    <div className="fx-rx" data-accounts={dids.length}>
      <div className="fx-rx-main">
        <AccountsBar data={data} dids={dids} onAdd={add} onRemove={remove} />
        {dids.length >= 2 ? (
          <>
            <RelationshipMap
              dids={dids}
              profiles={data.profiles}
              pairs={pairs}
              viewer={data.viewer}
              selected={selected}
              onSelect={setPicked}
            />
            <MapKey />
            {dids.length > 2 && (
              <PairTable
                data={data}
                pairs={pairs}
                selected={selected?.kind === 'pair' ? selected : null}
                onSelect={(a, b) => setPicked({ kind: 'pair', a, b })}
              />
            )}
          </>
        ) : (
          <p className="explore-placeholder">Add an account to compare it with.</p>
        )}
      </div>
      {pair && (
        <div className="fx-rx-below">
          <PairLists key={`${pair.a} ${pair.b}`} data={data} pair={pair} canAdd={canAdd} onAdd={add} />
        </div>
      )}
      <div className="fx-rx-side">
        {pair ? (
          <PairSummary data={data} pair={pair} />
        ) : selected?.kind === 'account' ? (
          <AccountDetail
            data={data}
            did={selected.did}
            canRemove={dids.length > 2}
            onRemove={() => remove(selected.did)}
          />
        ) : null}
      </div>
    </div>
  );
}

function MapKey() {
  return (
    <ul className="fx-rx-key" aria-label="Key">
      <li>
        <svg width="28" height="10" aria-hidden>
          <path d="M1,5 H27" className="fx-rx-key-solid" />
        </svg>
        Follows
      </li>
      <li>
        <svg width="28" height="10" aria-hidden>
          <path d="M1,5 H27" className="fx-rx-key-dash" />
        </svg>
        Doesn’t follow
      </li>
      <li>
        <svg width="28" height="10" aria-hidden>
          <path d="M1,5 H27" className="fx-rx-key-wide" />
        </svg>
        Wider: more likes, reposts, replies, quotes and mentions in 30 days
      </li>
    </ul>
  );
}

function AccountsBar({
  data,
  dids,
  onAdd,
  onRemove,
}: {
  data: RelationshipData;
  dids: readonly string[];
  onAdd: (did: string) => void;
  onRemove: (did: string) => void;
}) {
  const { at } = useNames(data);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const full = dids.length >= MAX_ACCOUNTS;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const input = value.trim();
    if (!input || busy) return;
    setBusy(true);
    setError(null);
    try {
      const id = await resolveIdentifier(input);
      if (dids.includes(id.did)) setError('Already in the comparison.');
      else {
        onAdd(id.did);
        setValue('');
      }
    } catch {
      setError('Couldn’t find that account.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fx-rx-accounts">
      <ul className="fx-rx-chips" aria-label="Accounts compared">
        {dids.map((did) => {
          const p = data.profiles.get(did);
          return (
            <li key={did} className="fx-rx-chip">
              <Avatar src={p?.avatar} name={nameOf(p ?? { did })} />
              <span>{did === data.viewer ? 'You' : at(did)}</span>
              {dids.length > 2 && (
                <button type="button" onClick={() => onRemove(did)} aria-label={`Remove ${at(did)}`} title="Remove">
                  <X size={12} aria-hidden />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <form className="fx-rx-add" onSubmit={submit}>
        <HandleTypeaheadInput
          value={value}
          onChange={setValue}
          placeholder={full ? `Up to ${MAX_ACCOUNTS} accounts` : 'Add a handle or DID'}
          disabled={full}
          listLabel="Accounts to add"
          wrapperStyle={{ flex: '1 1 180px' }}
          inputStyle={{
            width: '100%',
            height: 32,
            boxSizing: 'border-box',
            padding: '0 10px',
            background: 'var(--bg-primary)',
            border: '1px solid var(--border-strong)',
            borderRadius: 'var(--radius-control)',
            color: 'var(--text-primary)',
            fontFamily: 'var(--font-mono)',
            fontSize: 13,
            outline: 'none',
          }}
        />
        <button type="submit" className="fx-btn fx-btn-sm" disabled={full || busy || !value.trim()}>
          <Plus size={13} aria-hidden />
          Add
        </button>
        {error && (
          <p className="fx-rx-add-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </div>
  );
}
