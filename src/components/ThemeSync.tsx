'use client';

import { useEffect } from 'react';
import {
  applyTheme,
  getStoredTheme,
  getSystemTheme,
  getThemeChoice,
  SYSTEM_DARK_QUERY,
  THEME_STORAGE_KEY,
} from '@/lib/theme';

/**
 * Re-applies the theme to <html data-theme> after React hydrates.
 * The inline THEME_INIT_SCRIPT already sets the attribute before first
 * paint to avoid a flash, but React 19's hydration can wipe attributes
 * on <html> when there's any other mismatch elsewhere in the tree. This
 * effect runs once on mount to ensure the visitor's choice sticks.
 *
 * With no choice saved the theme follows the device, so this also listens
 * for the device switching between light and dark (on a schedule, or from
 * Control Center) and follows it while the page is open. The synthetic
 * storage event tells the toggles, which subscribe to the theme key, to
 * redraw their icon.
 */
export default function ThemeSync() {
  useEffect(() => {
    applyTheme(getStoredTheme());

    const media = window.matchMedia?.(SYSTEM_DARK_QUERY);
    if (!media) return;
    const follow = () => {
      if (getThemeChoice() !== 'system') return;
      applyTheme(getSystemTheme());
      window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: null }));
    };
    media.addEventListener('change', follow);
    return () => media.removeEventListener('change', follow);
  }, []);
  return null;
}
