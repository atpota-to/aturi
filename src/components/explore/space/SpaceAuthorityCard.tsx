'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Server } from 'lucide-react';
import { pdsHostname } from '@/utils/atproto/pdsServer';
import { resolveSpaceAuthority, type SpaceAuthority } from '@/utils/atproto/spaceIdentity';
import CopyButton from '../CopyButton';

/**
 * Tier 0 for the space authority: who runs the space and where its space-host
 * requests go. All of it comes out of the authority's DID document, so it
 * renders for a signed-out visitor exactly as it does for a member.
 *
 * The alpha let an authority publish a dedicated space host and signing key,
 * and this card used to say which it had found. In the beta both are simply
 * the account's PDS and its `#atproto` key, so there is nothing to choose
 * between and the card says so once.
 */
export default function SpaceAuthorityCard({
  did,
  handle,
}: {
  did: string;
  handle: string | null;
}) {
  const [authority, setAuthority] = useState<SpaceAuthority | null>(null);
  const [resolved, setResolved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setAuthority(null);
    setResolved(false);
    resolveSpaceAuthority(did).then((result) => {
      if (cancelled) return;
      setAuthority(result);
      setResolved(true);
    });
    return () => {
      cancelled = true;
    };
  }, [did]);

  const spaceHostName = authority ? pdsHostname(authority.spaceHost) : null;

  return (
    <section className="fx-card fx-sp-section">
      <div className="fx-sp-head">
        <h2 className="fx-sp-h2">Space authority</h2>
      </div>

      <div className="fx-sp-body">
        <dl className="fx-sp-fields">
          <Field label="Authority">
            <Link href={`/explore/${did}`} prefetch={false}>
              <code>{handle ? `@${handle}` : did}</code>
            </Link>
            <CopyButton value={did} label="Copy did" compact variant="subtle" iconOnly />
          </Field>

          <Field label="Space host">
            {!resolved ? (
              <span className="explore-muted">resolving…</span>
            ) : authority && spaceHostName ? (
              <>
                <Link
                  href={`/explore/pds/${encodeURIComponent(spaceHostName)}`}
                  prefetch={false}
                >
                  <Server size={12} aria-hidden />
                  <code>{authority.spaceHost}</code>
                </Link>
                <CopyButton
                  value={authority.spaceHost}
                  label="Copy space host"
                  compact
                  variant="subtle"
                  iconOnly
                />
              </>
            ) : (
              <span className="explore-muted">unknown</span>
            )}
          </Field>

        </dl>

        {resolved && authority && (
          <p className="fx-sp-note">
            A space is hosted by its authority’s PDS, and the credentials it
            issues are signed with the account’s ordinary #atproto key.
          </p>
        )}
        {resolved && !authority && (
          <p className="fx-sp-note">
            This DID document couldn’t be resolved, or publishes no service entry a
            space host could be reached at. Nothing in this space will load.
          </p>
        )}
      </div>
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
