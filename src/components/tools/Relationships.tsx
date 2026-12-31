'use client';

import { useEffect, useState } from 'react';
import { Maximize2, Network } from 'lucide-react';
import { useAtprotoSession } from '@/components/AtprotoSessionProvider';
import SignInGate from '@/components/SignInGate';
import { openRelationships } from '@/components/explore/relationship/open';
import RelationshipView from '@/components/explore/relationship/RelationshipView';
import { MAX_ACCOUNTS } from '@/lib/relationship';
import { resolveIdentifier } from '@/utils/atproto/identity';
import { ToolError, ToolForm, ToolSection, ToolShell } from './ToolFrame';
import { useToolQuery } from './useToolQuery';

const SLUG = 'relationships';

/** Handles, DIDs or profile links, split on commas, spaces or new lines. */
function splitAccounts(raw: string): string[] {
  return [...new Set(raw.split(/[\s,]+/).map((s) => s.trim().replace(/^@/, '')).filter(Boolean))];
}

type Resolved = { key: string; dids: string[]; missing: string[] };

/**
 * The relationship view as a tool: two to six accounts, from the address
 * (`?accounts=`), drawn in the page, with a button to take it full screen.
 * Given one account it compares it with the signed-in visitor, which is
 * what the explorer's Tools list links here with. For signed-in visitors
 * only (SignInGate); the form stays, so a link still shows what it is for.
 */
export default function Relationships() {
  const [{ accounts }, setQuery] = useToolQuery(['accounts']);
  const { did: viewer } = useAtprotoSession();
  const inputs = splitAccounts(accounts);
  const inputKey = inputs.join(',');
  const [resolved, setResolved] = useState<Resolved | null>(null);

  useEffect(() => {
    if (!inputKey) return undefined;
    let live = true;
    const list = inputKey.split(',');
    Promise.all(
      list.map((a) =>
        resolveIdentifier(a)
          .then((id) => id.did)
          .catch(() => null),
      ),
    ).then((got) => {
      if (!live) return;
      const dids = [...new Set(got.filter((d): d is string => !!d))].slice(0, MAX_ACCOUNTS);
      setResolved({ key: inputKey, dids, missing: list.filter((_, i) => !got[i]) });
    });
    return () => {
      live = false;
    };
  }, [inputKey]);

  const current = resolved?.key === inputKey ? resolved : null;
  // One account is a comparison with you.
  const dids =
    current && current.dids.length === 1 && viewer && current.dids[0] !== viewer
      ? [viewer, current.dids[0]]
      : (current?.dids ?? []);

  const form = (
    <ToolForm
      value={inputs.join(', ')}
      onSubmit={(v) => setQuery({ accounts: splitAccounts(v).join(',') })}
      label="Accounts to compare"
      placeholder="Two to six handles or DIDs, separated by commas"
      submitLabel="Compare"
      icon={<Network size={17} />}
      mono
    />
  );

  return (
    <ToolShell slug={SLUG} wide form={form} share={accounts ? `/tools/${SLUG}?accounts=${encodeURIComponent(accounts)}` : undefined}>
      <SignInGate feature="relationships">
        {!inputKey ? null : !current ? (
          <p className="explore-placeholder" role="status">
            Finding the accounts…
          </p>
        ) : (
          <>
            {current.missing.length > 0 && (
              <ToolError>
                Couldn’t find {current.missing.map((m) => `“${m}”`).join(', ')}. Check the spelling, or use a DID.
              </ToolError>
            )}
            {inputs.length > MAX_ACCOUNTS && (
              <p className="explore-placeholder">Only the first {MAX_ACCOUNTS} accounts are compared.</p>
            )}
            {dids.length > 0 && (
              <ToolSection
                title="Compared"
                meta={
                  <button type="button" className="fx-btn fx-btn-sm" onClick={() => openRelationships(dids)}>
                    <Maximize2 size={13} aria-hidden />
                    Full screen
                  </button>
                }
              >
                <RelationshipView dids={dids} onChange={(next) => setQuery({ accounts: next.join(',') }, { replace: true })} />
              </ToolSection>
            )}
          </>
        )}
      </SignInGate>
    </ToolShell>
  );
}
