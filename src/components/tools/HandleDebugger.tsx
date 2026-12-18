'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { AtSign, Check, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import {
  buildHandleChecks,
  handleVerdict,
  normalizeHandleInput,
  pdsEndpointFrom,
} from '@/lib/tools/handle';
import { toolHref } from '@/lib/tools/catalog';
import { CheckList, type CheckItem } from './Checks';
import { useHandleCheck } from './checkRuns';
import { ToolError, ToolFact, ToolFacts, ToolForm, ToolIntro, ToolSection, ToolShell, ToolCard, ToolVerdict } from './ToolFrame';
import { useToolQuery } from './useToolQuery';

const SLUG = 'handle';
const EXAMPLES = [{ value: 'bsky.app' }, { value: 'atproto.com' }, { value: 'aturi.to' }];

const VERDICT_ICON = {
  pass: <Check size={18} strokeWidth={2.6} />,
  warn: <TriangleAlert size={18} />,
  fail: <X size={18} strokeWidth={2.6} />,
  pending: <LoaderCircle size={18} className="fn-tool-spin" />,
};

/**
 * Checks a handle in both directions and says which step fails.
 * The logic is in src/lib/tools/handle.ts and the requests in
 * handleClient.ts; this draws the evidence as it arrives.
 *
 * Embedded in the Explorer's Checks tab, the handle is the account's own,
 * from the page rather than the query string, and the tool draws without its
 * head card or the identity the page around it already shows. The run is
 * shared (checkRuns.ts) with the tab's overview and with this page.
 */
export default function HandleDebugger({ subject, heading }: { subject?: string; heading?: ReactNode } = {}) {
  const [query, setQuery] = useToolQuery(['handle'] as const);
  const embedded = subject !== undefined;
  const raw = embedded ? subject : query.handle;
  const input = raw ? normalizeHandleInput(raw) : null;
  const handle = input?.ok ? input.handle : null;

  const run = useHandleCheck(handle);

  const evidence = run.data ?? (handle ? { handle } : null);
  const checks = evidence ? buildHandleChecks(evidence) : [];
  const verdict = evidence ? handleVerdict(evidence, checks) : null;
  const items: CheckItem[] = checks.map((check) => ({
    id: check.id,
    status: check.status,
    title: check.title,
    summary: check.summary,
    detail: check.detail?.map((line, index) => <div key={index}>{line}</div>),
    fix: check.fix?.map((line, index) => <p key={index}>{line}</p>),
  }));
  const document = run.data?.document;

  return (
    <ToolShell
      slug={SLUG}
      embedded={embedded}
      heading={heading}
      share={handle ? `${toolHref(SLUG)}?handle=${encodeURIComponent(handle)}` : undefined}
      form={
        <ToolForm
          value={raw}
          onSubmit={(value) => setQuery({ handle: value })}
          label="Handle to check"
          placeholder="alice.example.com"
          busy={run.status === 'loading'}
          examples={EXAMPLES}
          icon={<AtSign size={17} />}
        />
      }
    >
      {input && !input.ok && <ToolError>{input.reason}</ToolError>}
      {embedded && !raw && (
        <ToolVerdict tone="info" title="No handle to check" icon={<AtSign size={18} />}>
          The account’s DID document claims no handle, so there is nothing to resolve.
        </ToolVerdict>
      )}

      {verdict && evidence && (
        <>
          <ToolVerdict
            tone={verdict.tone === 'pending' ? 'info' : verdict.tone}
            title={verdict.title}
            icon={VERDICT_ICON[verdict.tone]}
          >
            {verdict.text}
          </ToolVerdict>

          <ToolSection
            title="Checks"
            meta={
              run.status === 'loading' ? (
                'Checking…'
              ) : (
                <button type="button" className="fn-tool-link" onClick={run.rerun}>
                  Check again
                </button>
              )
            }
          >
            <CheckList checks={items} label={`Checks for ${evidence.handle}`} />
          </ToolSection>

          {/* The Explorer around an embedded check already shows the account. */}
          {verdict.did && !embedded && (
            <ToolSection title="Identity">
              <ToolCard>
                <ToolFacts>
                  <ToolFact label="Handle" copy={evidence.handle}>
                    {evidence.handle}
                  </ToolFact>
                  <ToolFact label="DID" copy={verdict.did}>
                    {verdict.did}
                  </ToolFact>
                  {pdsEndpointFrom(document) && (
                    <ToolFact label="PDS">
                      <Link
                        href={`/explore/pds/${encodeURIComponent(
                          (pdsEndpointFrom(document) as string).replace(/^https?:\/\//, '').replace(/\/$/, ''),
                        )}`}
                        prefetch={false}
                      >
                        {(pdsEndpointFrom(document) as string).replace(/^https?:\/\//, '')}
                      </Link>
                    </ToolFact>
                  )}
                </ToolFacts>
                <div className="fn-tool-actions">
                  <Link href={`/explore/${verdict.did}`} prefetch={false} className="fx-btn fx-btn-sm">
                    Open in the Explorer
                  </Link>
                </div>
              </ToolCard>
            </ToolSection>
          )}
        </>
      )}

      {!raw && !embedded && (
        <ToolIntro
          items={[
            {
              term: 'The domain names a DID',
              text: (
                <>
                  A TXT record at <code>_atproto.&lt;handle&gt;</code> or a file at{' '}
                  <code>/.well-known/atproto-did</code>. Either is enough.
                </>
              ),
            },
            {
              term: 'The DID claims the domain',
              text: (
                <>
                  The DID document lists <code>at://&lt;handle&gt;</code> first under <code>alsoKnownAs</code>.
                  Otherwise apps show <code>handle.invalid</code>.
                </>
              ),
            },
            {
              term: 'The account is reachable',
              text: 'Its PDS serves the repository, reports it active and agrees on the handle.',
            },
            {
              term: 'Bluesky has caught up',
              text: 'The AppView’s copy of the handle can lag behind a change.',
            },
          ]}
        />
      )}
    </ToolShell>
  );
}
