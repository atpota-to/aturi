'use client';

import { useMemo, useSyncExternalStore } from 'react';
import {
  ACCOUNT_NAMES,
  getAccountNames,
  getAccountNamesOnServer,
  setAccountNames,
  subscribeAccountNames,
  type AccountNames,
} from '@/lib/explorerView';
import type { AtRecord } from '@/utils/atproto/pdsClient';
import { previewDid } from '@/utils/atproto/previewExtractors';
import { Segmented } from './lexicons/primitives';
import { useHandles } from './lexicons/useDidLabel';

const NAMES_LABELS: Record<AccountNames, string> = { handles: 'Handles', dids: 'DIDs' };
const NAMES_OPTIONS = ACCOUNT_NAMES.map((value) => ({ value, label: NAMES_LABELS[value] }));
const NOBODY: string[] = [];

function useAccountNames(): AccountNames {
  return useSyncExternalStore(subscribeAccountNames, getAccountNames, getAccountNamesOnServer);
}

/**
 * Handles or DIDs: how the accounts a collection's records point at are
 * named (src/lib/explorerView.ts).
 */
export function AccountNamesSwitch() {
  return (
    <Segmented
      ariaLabel="Show accounts as"
      options={NAMES_OPTIONS}
      value={useAccountNames()}
      onChange={setAccountNames}
    />
  );
}

/**
 * The accounts a list of records points at: whether there are any, which is
 * when the switch has something to do, and the lookup previewFor names them
 * with. The lookup is undefined when the visitor chose DIDs, and nothing is
 * fetched then.
 */
export function useRecordAccounts(records: readonly AtRecord[]): {
  any: boolean;
  handleOf: ((did: string) => string | null) | undefined;
} {
  const names = useAccountNames();
  const dids = useMemo(
    () => records.map((rec) => previewDid(rec.value)).filter((did) => did !== null),
    [records],
  );
  const handleOf = useHandles(names === 'handles' ? dids : NOBODY);
  return { any: dids.length > 0, handleOf: names === 'handles' ? handleOf : undefined };
}
