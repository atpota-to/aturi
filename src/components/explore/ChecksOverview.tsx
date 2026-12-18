'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { IdentityBundle } from '@/utils/atproto/identity';
import { pdsHostname } from '@/utils/atproto/pdsServer';
import { labelSourceWords } from '@/lib/tools/accountChecks';
import { formatCount } from '@/lib/tools/labels';
import { buildHandleChecks, handleVerdict, normalizeHandleInput } from '@/lib/tools/handle';
import { isBlueskyHost } from '@/lib/tools/pdsVersion';
import { relayVerdict, type RelayInput } from '@/lib/tools/relay';
import { CheckMark, STATUS_WORD, type CheckStatus } from '@/components/tools/Checks';
import { useHandleCheck, usePdsTarget, usePdsVersion } from '@/components/tools/checkRuns';
import { useRelayStatuses } from '@/components/tools/RelayStatusList';
import { useAccountChecks, type LabelCheckState, type VisibilityCheckState } from './useAccountChecks';

/** The Checks tab's views, other than this one. */
export type CheckView = 'labels' | 'visibility' | 'handle' | 'relays' | 'pds';

/**
 * The Checks tab's first sheet: every check on the account, one row each,
 * with how it came out, and each row opening that check's own view, which is
 * the tool itself, embedded (RepoExplorer's RepoViewPanel).
 *
 * The rows are the tool pages' check list (Checks.tsx, .fn-tool-checks), as
 * links. Labels and visibility are the account card's two checks
 * (useAccountChecks), which run as the page opens. The others start here, as
 * the tab opens, and nowhere sooner: the handle debugger asks the app's own
 * server to look up DNS, so it is not something to spend on every visit. All
 * of them are shared runs (checkRuns.ts), so a row and the view it opens are
 * one run, kept for ten minutes.
 *
 * The PDS version check is left out for a host Bluesky runs: those report a
 * commit hash, never a release, and the row would say "can't compare" for
 * most accounts.
 */
export default function ChecksOverview({
  identity,
  hrefFor,
}: {
  identity: IdentityBundle;
  /** Where a row goes: its view of the Checks tab. */
  hrefFor: (view: CheckView) => string;
}) {
  const host = identity.pds ? pdsHostname(identity.pds) : '';
  return (
    <ol className="fx-card fn-tool-checks fx-checks-overview" aria-label="Checks on this account">
      <LabelsItem did={identity.did} href={hrefFor('labels')} />
      <VisibilityItem did={identity.did} href={hrefFor('visibility')} />
      <HandleItem handle={identity.handle} href={hrefFor('handle')} />
      {host ? (
        <RelaysItem host={host} href={hrefFor('relays')} />
      ) : (
        <Item href={hrefFor('relays')} title="Relays" status="skip">
          The DID document names no PDS, so there is no host to ask about.
        </Item>
      )}
      {host && !isBlueskyHost(host) && <PdsItem host={host} href={hrefFor('pds')} />}
    </ol>
  );
}

/** One check: its mark, its name and status word, how it came out, and the way to it. */
function Item({
  href,
  title,
  status,
  children,
}: {
  href: string;
  title: string;
  status: CheckStatus;
  children: ReactNode;
}) {
  return (
    <li>
      {/* Replaces, as the folder tabs do: Back leaves the page rather than
          stepping back through its views. */}
      <Link href={href} replace scroll={false} prefetch={false} className="fn-tool-check" data-status={status}>
        <CheckMark status={status} />
        <span className="fx-checks-overview-body">
          <span className="fn-tool-check-head">
            <span className="fn-tool-check-title">{title}</span>
            <span className="fn-tool-check-state">{STATUS_WORD[status]}</span>
          </span>
          <span className="fn-tool-check-summary">{children}</span>
        </span>
        <ChevronRight size={16} aria-hidden className="fx-checks-overview-go" />
      </Link>
    </li>
  );
}

/** A verdict's title or a service's message as a sentence, with its full stop. */
function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function labelsReading(state: LabelCheckState): { status: CheckStatus; text: string } {
  switch (state.kind) {
    case 'asking':
      return { status: 'pending', text: 'Asking Bluesky’s moderation service.' };
    case 'scanning': {
      const { summary, progress } = state;
      const so = `${summary.active === 0 ? 'None' : formatCount(summary.active)} so far`;
      return {
        status: 'pending',
        text: progress
          ? `${so}. Asking every labeler: ${formatCount(progress.checked + progress.failed)} of ${formatCount(progress.total)}.`
          : `${so}. Listing every labeler.`,
      };
    }
    case 'done': {
      const { summary, progress, stopped } = state;
      const end = stopped ? `, before the scan was stopped at ${formatCount(progress.checked)} labelers` : '';
      if (summary.moderation.length > 0) {
        const others = summary.active - 1;
        return {
          status: 'warn',
          text: `Bluesky’s moderation service applied “${summary.moderation[0]}”${others > 0 ? `, and there ${others === 1 ? 'is one other' : `are ${others} others`}` : ''}${end}.`,
        };
      }
      if (summary.active === 0) {
        return {
          status: 'pass',
          text: stopped ? `None${end}.` : `None from ${formatCount(progress.total)} labelers.`,
        };
      }
      return {
        status: 'info',
        text: `${summary.active === 1 ? 'One label' : `${formatCount(summary.active)} labels`}, ${labelSourceWords(summary)}${end}.`,
      };
    }
    case 'absent':
      return { status: state.absence === 'suspended' ? 'fail' : 'skip', text: sentence(state.message) };
    case 'error':
      return { status: 'skip', text: sentence(`Couldn’t finish: ${state.message}`) };
  }
}

function LabelsItem({ did, href }: { did: string; href: string }) {
  const { labels } = useAccountChecks(did);
  const { status, text } = labelsReading(labels);
  return (
    <Item href={href} title="Labels" status={status}>
      {text}
    </Item>
  );
}

const VISIBILITY_STATUS: Record<'pending' | 'pass' | 'info' | 'warn' | 'fail', CheckStatus> = {
  pending: 'pending',
  pass: 'pass',
  info: 'info',
  warn: 'warn',
  fail: 'fail',
};

function visibilityReading(state: VisibilityCheckState): { status: CheckStatus; text: string } {
  switch (state.kind) {
    case 'waiting':
      return { status: 'pending', text: 'Starts once Bluesky’s moderation service has answered.' };
    case 'running':
      return { status: 'pending', text: `${state.summary.done} of ${state.summary.dots.length} checks back.` };
    case 'done':
      return { status: VISIBILITY_STATUS[state.summary.tone], text: sentence(state.summary.title) };
    case 'absent':
      return {
        status: 'skip',
        text:
          state.absence === 'deactivated'
            ? 'The account is deactivated, so there is nothing for Bluesky to show or hide.'
            : 'The account has no Bluesky profile, so there is nothing for Bluesky to show or hide.',
      };
    case 'error':
      return { status: 'skip', text: sentence(`Couldn’t check: ${state.message}`) };
  }
}

function VisibilityItem({ did, href }: { did: string; href: string }) {
  const { visibility } = useAccountChecks(did);
  const { status, text } = visibilityReading(visibility);
  return (
    <Item href={href} title="Visibility" status={status}>
      {text}
    </Item>
  );
}

function HandleItem({ handle: claimed, href }: { handle: string | null; href: string }) {
  const input = claimed ? normalizeHandleInput(claimed) : null;
  const handle = input?.ok ? input.handle : null;
  const run = useHandleCheck(handle);
  let status: CheckStatus;
  let text: string;
  if (!claimed) {
    status = 'skip';
    text = 'The DID document claims no handle.';
  } else if (!handle) {
    status = 'fail';
    text = input && !input.ok ? input.reason : 'The handle could not be read.';
  } else {
    const evidence = run.data ?? { handle };
    const verdict = handleVerdict(evidence, buildHandleChecks(evidence));
    status = verdict.tone;
    text = sentence(run.status === 'error' ? `Couldn’t check: ${run.error}` : verdict.title);
    if (run.status === 'error') status = 'skip';
  }
  return (
    <Item href={href} title="Handle" status={status}>
      {text}
    </Item>
  );
}

function hostInput(host: string): Extract<RelayInput, { ok: true }> {
  return { ok: true, kind: 'host', host };
}

function RelaysItem({ host, href }: { host: string; href: string }) {
  const target = usePdsTarget(hostInput(host));
  const relays = useRelayStatuses(host);
  const verdict = relayVerdict(host, relays.results, target.data?.pds);
  return (
    <Item href={href} title="Relays" status={verdict.tone}>
      {sentence(verdict.short)}
    </Item>
  );
}

function PdsItem({ host, href }: { host: string; href: string }) {
  const target = usePdsTarget(hostInput(host));
  const { probe, listFailed, verdict } = usePdsVersion(target.data ?? null);
  let status: CheckStatus;
  let text: string;
  if (target.status === 'error') {
    status = 'skip';
    text = sentence(`Couldn’t ask ${host}: ${target.error}`);
  } else if (verdict) {
    status = verdict.tone;
    text = sentence(verdict.title);
  } else if (listFailed) {
    status = 'skip';
    text = `${host} reports ${probe?.version}, but the release list couldn’t be read.`;
  } else {
    status = 'pending';
    text = probe ? `It reports ${probe.version}. Reading the release list.` : `Asking ${host} what it runs.`;
  }
  return (
    <Item href={href} title="PDS version" status={status}>
      {text}
    </Item>
  );
}
