'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { LockKeyhole } from 'lucide-react';
import { useAtprotoSession } from '@/components/AtprotoSessionProvider';
import SignInPanel from '@/components/explore/SignInPanel';

/**
 * Where the site draws the line between what anyone can look at and what
 * needs a signed-in account.
 *
 * Nearly everything here reads public records for anyone. A few features
 * read across other people's accounts in a way that could be turned on them,
 * such as mapping who follows and engages with whom across several accounts.
 * Those are for signed-in visitors only, so that whoever uses one does so as
 * an account, under the terms' acceptable use section (§5).
 *
 * Each such feature is named in GATED_FEATURES and goes through this one
 * component, so the list is in one place and so is the check. When signing
 * in gains a step for accepting the terms, the check belongs in `useGate`,
 * and every gated feature gets it at once.
 */
export const GATED_FEATURES = {
  relationships: {
    title: 'Sign in to explore relationships',
    why: 'This compares accounts: who follows whom, whom they both follow, and how often they liked, replied to, reposted, quoted or mentioned each other in the last 30 days. It reads only public records, but put together they map people’s connections, so it’s for signed-in accounts.',
  },
} as const satisfies Record<string, { title: string; why: string }>;

export type GatedFeature = keyof typeof GATED_FEATURES;

export type GateState = 'checking' | 'signed-out' | 'allowed';

/** Whether a gated feature may be shown to this visitor. */
export function useGate(feature: GatedFeature): GateState {
  void feature;
  const { did, loading } = useAtprotoSession();
  if (loading) return 'checking';
  return did ? 'allowed' : 'signed-out';
}

/**
 * A gated feature's content for a signed-in visitor, and otherwise what it
 * is, why it needs an account, and the sign-in form.
 */
export default function SignInGate({
  feature,
  defaultInput,
  children,
}: {
  feature: GatedFeature;
  /** Prefills the sign-in form's handle. */
  defaultInput?: string;
  children: ReactNode;
}) {
  const state = useGate(feature);
  if (state === 'allowed') return <>{children}</>;
  if (state === 'checking') {
    return (
      <p className="explore-placeholder" role="status">
        Checking sign-in…
      </p>
    );
  }
  const { title, why } = GATED_FEATURES[feature];
  return (
    <section className="fn-gate" aria-labelledby={`fn-gate-${feature}`}>
      <h2 id={`fn-gate-${feature}`} className="fn-gate-title">
        <LockKeyhole size={16} aria-hidden />
        {title}
      </h2>
      <p className="fn-gate-why">{why}</p>
      <SignInPanel defaultInput={defaultInput} />
      <p className="fn-gate-terms">
        Using it to harass, track or stalk people is against the{' '}
        <Link href="/terms" prefetch={false}>
          terms
        </Link>
        .
      </p>
    </section>
  );
}
