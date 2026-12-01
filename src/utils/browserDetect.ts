import { useSyncExternalStore } from 'react';
import { APP_STORE_URL } from '@/lib/appStore';

export type Browser = 'chrome' | 'firefox' | 'safari' | 'edge' | 'other';

export const BROWSER_LABELS: Record<Browser, string> = {
  chrome: 'Chrome',
  firefox: 'Firefox',
  safari: 'Safari',
  edge: 'Edge',
  other: 'browser',
};

// Browsers we don't support (Edge) get `null` so the UI falls back to the
// supported-browsers list. Safari's extension comes inside the Aturi app, so
// its link is the App Store listing, on iPhone, iPad and Mac alike; it is
// null, and Safari unsupported, until that listing's id is configured
// (src/lib/appStore.ts). Every browser on iOS reports itself as Safari here,
// which is the right answer: the app is the only way to get Aturi on iOS.
export const EXTENSION_URLS: Record<Browser, string | null> = {
  chrome: 'https://chromewebstore.google.com/detail/aturi/miblfaecnjbdoabhdmjfagocfokmpmnf',
  firefox: 'https://addons.mozilla.org/en-US/firefox/addon/aturi/',
  edge: null,
  safari: APP_STORE_URL,
  other: null,
};

export const SUPPORTED_BROWSERS: Browser[] = APP_STORE_URL
  ? ['chrome', 'firefox', 'safari']
  : ['chrome', 'firefox'];

export function detectBrowser(): Browser {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent;

  if (ua.includes('Edg/')) return 'edge';
  if (ua.includes('Firefox/')) return 'firefox';
  if (ua.includes('Safari/') && !ua.includes('Chrome/') && !ua.includes('Chromium/')) {
    return 'safari';
  }
  if (ua.includes('Chrome/') || ua.includes('Chromium/')) return 'chrome';
  return 'other';
}

const emptySubscribe = () => () => {};

/**
 * SSR-safe browser detection for client components. Renders `null` on the
 * server (callers fall back to a generic label), the real browser after
 * hydration — without the setState-in-effect pattern that trips
 * react-hooks/set-state-in-effect and forces a second render pass.
 */
export function useDetectedBrowser(): Browser | null {
  return useSyncExternalStore(emptySubscribe, detectBrowser, () => null);
}
