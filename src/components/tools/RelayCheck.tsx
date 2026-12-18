'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { Check, LoaderCircle, RadioTower, TriangleAlert, X } from 'lucide-react';
import { RELAYS, normalizeRelayInput, relayVerdict, requestCrawlCommand, type RelayInput } from '@/lib/tools/relay';
import { toolHref } from '@/lib/tools/catalog';
import { usePdsTarget } from './checkRuns';
import { RelayStatusRows, useRelayStatuses } from './RelayStatusList';
import {
  ToolCard,
  ToolCode,
  ToolError,
  ToolFact,
  ToolFacts,
  ToolForm,
  ToolIntro,
  ToolSection,
  ToolShell,
  ToolVerdict,
} from './ToolFrame';
import { useToolQuery } from './useToolQuery';

const SLUG = 'relay';
const EXAMPLES = [{ value: 'blacksky.app' }, { value: 'eurosky.social' }, { value: '@bsky.app' }];

const VERDICT_ICON = {
  pass: <Check size={18} strokeWidth={2.6} />,
  warn: <TriangleAlert size={18} />,
  fail: <X size={18} strokeWidth={2.6} />,
  pending: <LoaderCircle size={18} className="fn-tool-spin" />,
};

/**
 * Asks each relay what it knows about a PDS host. The logic is in
 * src/lib/tools/relay.ts; the rows are RelayStatusList.tsx.
 *
 * Embedded in the Explorer's Checks tab, `subject` is the account's PDS
 * host, from the page rather than the query string, and the tool draws
 * without its head card or the host's facts, which the Explorer's PDS page
 * has. Its runs are shared (checkRuns.ts) with the tab's overview.
 */
export default function RelayCheck({ subject, heading }: { subject?: string; heading?: ReactNode } = {}) {
  const [query, setQuery] = useToolQuery(['host'] as const);
  const embedded = subject !== undefined;
  const raw = embedded ? subject : query.host;
  const input: RelayInput | null = embedded
    ? subject
      ? { ok: true, kind: 'host', host: subject }
      : null
    : raw
      ? normalizeRelayInput(raw)
      : null;
  const valid = input?.ok ? input : null;

  const run = usePdsTarget(valid);
  const target = run.data ?? null;
  const relays = useRelayStatuses(target?.host ?? null);
  const verdict = target ? relayVerdict(target.host, relays.results, target.pds) : null;
  // Ask the first relay that has not heard of the host; failing that, the first.
  const crawlRelay =
    relays.results.find((r) => r.answer?.state === 'unknown')?.relay ?? relays.results[0]?.relay ?? RELAYS[0];

  return (
    <ToolShell
      slug={SLUG}
      embedded={embedded}
      heading={heading}
      share={valid ? `${toolHref(SLUG)}?host=${encodeURIComponent(raw.trim())}` : undefined}
      form={
        <ToolForm
          value={raw}
          onSubmit={(value) => setQuery({ host: value })}
          label="PDS hostname, or a handle or DID to look up its PDS"
          placeholder="pds.example.com"
          busy={run.status === 'loading' || relays.loading}
          examples={EXAMPLES}
          icon={<RadioTower size={17} />}
        />
      }
    >
      {input && !input.ok && <ToolError>{input.reason}</ToolError>}
      {run.status === 'error' && <ToolError onRetry={run.retryable ? run.rerun : undefined}>{run.error}</ToolError>}
      {run.status === 'loading' && !target && (
        <ToolVerdict tone="info" title="Finding the PDS" icon={VERDICT_ICON.pending}>
          Working out whether this is a PDS hostname or an account.
        </ToolVerdict>
      )}

      {target && verdict && (
        <>
          <ToolVerdict
            tone={verdict.tone === 'pending' ? 'info' : verdict.tone}
            title={verdict.title}
            icon={VERDICT_ICON[verdict.tone]}
          >
            {verdict.text}
          </ToolVerdict>

          <ToolSection
            title="Relays"
            meta={
              relays.loading ? (
                'Asking…'
              ) : (
                <button type="button" className="fn-tool-link" onClick={relays.rerun}>
                  Ask again
                </button>
              )
            }
          >
            <ToolCard flush className="fn-tool-relay-card">
              <RelayStatusRows results={relays.results} />
            </ToolCard>
            <p className="fn-tool-note fn-tool-relay-note">
              Each relay counts only the accounts it has seen. The sequence number is how far it has read.
            </p>
          </ToolSection>

          {verdict.explainCrawl && (
            <ToolSection title="Asking to be crawled">
              <ToolCard>
                <p>
                  A PDS asks relays to read it with <code>com.atproto.sync.requestCrawl</code>. The reference PDS
                  sends it to every relay in <code>PDS_CRAWLERS</code>, so check that setting first. To ask by hand:
                </p>
                <ToolCode copy={requestCrawlCommand(crawlRelay.host, target.host)} label="command">
                  {requestCrawlCommand(crawlRelay.host, target.host)}
                </ToolCode>
                <p className="fn-tool-note fn-tool-relay-note">
                  This page doesn’t send it. The relay connects back to that hostname, so the PDS must answer over
                  https there.
                </p>
              </ToolCard>
            </ToolSection>
          )}

          {!embedded && (
            <ToolSection title="The host">
              <ToolCard>
                <ToolFacts>
                  <ToolFact label="Hostname" copy={target.host}>
                    {target.host}
                  </ToolFact>
                  <ToolFact label="Answers as a PDS" plain>
                    {target.pds === undefined
                      ? 'Asking…'
                      : target.pds.reachable
                        ? 'Yes'
                        : 'No. It did not answer describeServer.'}
                  </ToolFact>
                  {target.pds?.did && (
                    <ToolFact label="Server DID" copy={target.pds.did}>
                      {target.pds.did}
                    </ToolFact>
                  )}
                  {target.pds?.version && <ToolFact label="Version">{target.pds.version}</ToolFact>}
                  {target.account && (
                    <ToolFact label="Looked up from">
                      <Link href={`/explore/${target.account.did}`} prefetch={false}>
                        {target.account.handle ? `@${target.account.handle}` : target.account.did}
                      </Link>
                    </ToolFact>
                  )}
                </ToolFacts>
                {target.pds?.reachable && (
                  <div className="fn-tool-actions">
                    <Link
                      href={`/explore/pds/${encodeURIComponent(target.host)}`}
                      prefetch={false}
                      className="fx-btn fx-btn-sm"
                    >
                      Open this PDS in the Explorer
                    </Link>
                  </div>
                )}
              </ToolCard>
            </ToolSection>
          )}
        </>
      )}

      {!raw && !embedded && (
        <ToolIntro
          title="How it works"
          items={[
            {
              term: 'A PDS asks to be crawled',
              text: (
                <>
                  It sends <code>com.atproto.sync.requestCrawl</code> with its hostname. Until then, the relay
                  doesn’t know it exists.
                </>
              ),
            },
            {
              term: 'The relay subscribes to it',
              text: 'It reads the host’s event stream and passes every record on. Apps read relays, not each PDS.',
            },
            {
              term: 'Each relay reports what it knows',
              text: (
                <>
                  <code>com.atproto.sync.getHostStatus</code> gives a status, an account count and how far it has
                  read. {RELAYS.length} relays are asked.
                </>
              ),
            },
            {
              term: 'The host is asked too',
              text: 'To tell a PDS that is down from one that was never crawled.',
            },
          ]}
        />
      )}
    </ToolShell>
  );
}
