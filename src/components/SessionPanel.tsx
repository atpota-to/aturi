'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, LogIn, LogOut, Settings, Telescope, User } from 'lucide-react';
import { useAtprotoSession } from './AtprotoSessionProvider';
import HandleTypeaheadInput from './oauth/HandleTypeaheadInput';
import ScopeSelector from './oauth/ScopeSelector';
import { useSignInFlow } from './oauth/useSignInFlow';
import { useSessionProfile } from './useSessionProfile';
import { encodeRepo } from '@/utils/atproto/urls';

type Props = {
  /** Called when the user clicks a nav link — lets the parent close the menu. */
  onNavigate?: () => void;
  /**
   * Notifies the parent when the sign-in flow is taking over the panel
   * (handle input or scope picker visible). The compact header uses
   * this to hide unrelated nav rows so the form doesn't push the panel
   * to a tall, scrolly layout.
   */
  onSignInActiveChange?: (active: boolean) => void;
};

/**
 * Inline session UI for the compact header's expanding menu panel. Renders
 * as a stack of compact-nav-link rows, NOT a dropdown (the parent panel
 * is already a popover). When signed out: a "Sign in" row that expands
 * into a handle input + scope picker so the OAuth flow happens without
 * leaving the current page. When signed in: a small "signed in as
 * @handle" header and quick actions for the user's repo / settings /
 * sign-out.
 */
export default function SessionPanel({ onNavigate, onSignInActiveChange }: Props) {
  const { session, did, signOut, loading } = useAtprotoSession();
  const profile = useSessionProfile(did);
  const {
    step: signInStep,
    setStep: setSignInStep,
    pendingAccount,
    busy,
    error,
    setError,
    proceedToScopes,
    backToHandle,
    submitScopes,
  } = useSignInFlow('idle');
  const [signInValue, setSignInValue] = useState('');

  // Mirror the flow's active/idle status up to the parent so it can
  // hide adjacent nav rows while the form is taking over the panel.
  // No setState inside — just a prop call — so this stays compliant
  // with react-hooks/set-state-in-effect.
  useEffect(() => {
    onSignInActiveChange?.(signInStep !== 'idle');
  }, [signInStep, onSignInActiveChange]);

  if (loading) return null;

  // ─── Signed out ─────────────────────────────────────────────────────────
  if (!session) {
    if (signInStep === 'handle') {
      return (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            proceedToScopes(signInValue);
          }}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '0.5rem',
            padding: '0.625rem 0.75rem',
            background: 'var(--surface-subtle)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-control)',
          }}
        >
          <div style={headerRowStyle()}>
            <button
              type="button"
              onClick={() => {
                setSignInStep('idle');
                setError(null);
              }}
              aria-label="Back"
              style={iconBackButtonStyle()}
            >
              <ArrowLeft size={14} />
            </button>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '0.9375rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                Sign in with your handle
              </div>
              <div style={{ fontSize: '0.7rem', color: 'var(--text-tertiary)' }}>
                You&rsquo;ll come back to this page when finished.
              </div>
            </div>
          </div>
          <HandleTypeaheadInput
            value={signInValue}
            onChange={setSignInValue}
            placeholder="handle.bsky.social"
            inputStyle={inputStyle()}
          />
          <button
            type="submit"
            disabled={!signInValue.trim()}
            style={primaryButtonStyle({ disabled: !signInValue.trim() })}
          >
            Next →
          </button>
        </form>
      );
    }

    if (signInStep === 'scopes') {
      return (
        <div
          style={{
            padding: '0.625rem 0.75rem',
            background: 'var(--surface-subtle)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-control)',
          }}
        >
          <ScopeSelector
            account={pendingAccount}
            busy={busy}
            error={error}
            onBack={backToHandle}
            onContinue={submitScopes}
          />
        </div>
      );
    }

    return (
      <div className="compact-nav-grid">
        <button
          type="button"
          onClick={() => {
            setError(null);
            setSignInStep('handle');
          }}
          // Two of the menu's three columns (chrome.css, "One grid").
          // fn-menu-signin: hidden where the bar shows its own Sign in.
          className="compact-nav-link compact-nav-link-accent fn-menu-span-2 fn-menu-signin"
          style={{ font: 'inherit', textAlign: 'left', width: '100%' }}
        >
          <LogIn size={16} />
          <span>Sign in</span>
        </button>
        {/* `prefetch={false}`: this is the signed-out branch, so every
            anonymous visitor prefetched an account page they have no session
            for, on every page load. Blocked from crawlers by robots.txt, but
            it was never worth the request for readers either. */}
        <Link
          href="/account"
          className="compact-nav-link"
          prefetch={false}
          onClick={onNavigate}
        >
          <Settings size={16} />
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'baseline',
              gap: '0.4rem',
              flexWrap: 'wrap',
            }}
          >
            Settings
            {/* Says the settings are this browser's until you sign in. Kept
                for screen readers but not drawn where the tile is a single
                column, which has no room for it (chrome.css, "One grid"). */}
            <span
              className="fn-menu-local"
              style={{
                fontSize: '0.6875rem',
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                color: 'var(--text-tertiary)',
              }}
            >
              local
            </span>
          </span>
        </Link>
      </div>
    );
  }

  // ─── Signed in ──────────────────────────────────────────────────────────
  const handle = profile?.handle || (did ? did.slice(0, 24) : null);
  const displayName = profile?.displayName?.trim() || handle;
  const avatar = profile?.avatar;

  return (
    <>
      {/* Identity card. Uses the same border / background / padding as the
          compact-nav-link rows that follow so the section reads as a
          coherent stack instead of an un-styled header floating above a
          list of action cards. The avatar is sized slightly larger than
          the row icons (32 vs 16) to give the user's identity some
          presence without breaking horizontal alignment. */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.75rem',
          padding: '0.625rem 0.75rem',
          background: 'var(--surface-subtle)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-control)',
        }}
      >
        {avatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatar}
            alt=""
            width={32}
            height={32}
            style={{
              width: 32,
              height: 32,
              borderRadius: '50%',
              objectFit: 'cover',
              flexShrink: 0,
              background: 'var(--bg-secondary)',
            }}
          />
        ) : (
          <span
            style={{
              width: 32,
              height: 32,
              borderRadius: '50%',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'var(--accent-soft)',
              color: 'var(--accent-soft-fg)',
              flexShrink: 0,
            }}
          >
            <User size={16} />
          </span>
        )}
        <div style={{ minWidth: 0, lineHeight: 1.25, flex: 1 }}>
          <div
            style={{
              fontSize: '0.9375rem',
              fontWeight: 700,
              color: 'var(--text-primary)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {displayName}
          </div>
          {handle && (
            <div
              style={{
                marginTop: '0.125rem',
                fontSize: '0.7rem',
                color: 'var(--text-tertiary)',
                fontFamily: 'var(--font-mono)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              @{handle}
            </div>
          )}
        </div>
      </div>

      <div className="compact-nav-grid">
        {did && (
          <Link
            href={`/explore/${encodeRepo(did)}`}
            prefetch={false}
            className="compact-nav-link"
            onClick={onNavigate}
          >
            <Telescope size={16} />
            <span>My repo</span>
          </Link>
        )}
        {/* Same slot as "sign in" once you're signed in: the way into your
            own account, so it carries the same accent. */}
        <Link
          href="/account"
          className="compact-nav-link compact-nav-link-accent"
          prefetch={false}
          onClick={onNavigate}
        >
          <Settings size={16} />
          <span>Settings</span>
        </Link>
        {/* Third across, on the menu's three columns, rather than a row of
            its own under the other two. */}
        <button
          type="button"
          onClick={async () => {
            onNavigate?.();
            await signOut();
          }}
          className="compact-nav-link"
          style={{
            // The class styles a hover-translate which conflicts a bit with
            // a button; override font defaults so it matches the link rows.
            font: 'inherit',
            textAlign: 'left',
            color: 'var(--danger)',
            width: '100%',
          }}
        >
          <LogOut size={16} />
          <span>Sign out</span>
        </button>
      </div>
    </>
  );
}

// ─── Style helpers ────────────────────────────────────────────────────────

function headerRowStyle(): React.CSSProperties {
  return {
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
  };
}

function iconBackButtonStyle(): React.CSSProperties {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 28,
    height: 28,
    background: 'var(--bg-secondary)',
    border: '1px solid var(--border-medium)',
    borderRadius: 'var(--radius-control)',
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    flexShrink: 0,
  };
}

function inputStyle(): React.CSSProperties {
  return {
    width: '100%',
    height: 36,
    boxSizing: 'border-box',
    padding: '0 0.75rem',
    background: 'var(--bg-secondary)',
    border: '1px solid var(--border-strong)',
    borderRadius: 'var(--radius-control)',
    color: 'var(--text-primary)',
    fontFamily: 'var(--font-mono)',
    fontSize: '0.8125rem',
    outline: 'none',
  };
}

function primaryButtonStyle({ disabled }: { disabled?: boolean } = {}): React.CSSProperties {
  return {
    height: 36,
    padding: '0 0.875rem',
    background: 'var(--accent-moss)',
    color: 'var(--text-on-accent)',
    border: '1px solid var(--accent-moss)',
    borderRadius: 'var(--radius-control)',
    fontFamily: 'var(--font-sans)',
    fontSize: '0.875rem',
    fontWeight: 600,
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.6 : 1,
  };
}
