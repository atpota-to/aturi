export type Theme = 'dark' | 'light';

/**
 * What the visitor chose. `system` is the absence of a choice: the theme
 * follows the device's light or dark setting, and keeps following it when
 * that changes. It is stored as no key at all, so everyone who never picked
 * a theme is on `system` without a migration.
 */
export type ThemeChoice = Theme | 'system';

export const THEME_STORAGE_KEY = 'aturi.theme';

/**
 * The theme when the device states no preference, and what the server
 * renders before THEME_INIT_SCRIPT has read the device.
 */
export const DEFAULT_THEME: Theme = 'light';

/** The device setting `system` follows. */
export const SYSTEM_DARK_QUERY = '(prefers-color-scheme: dark)';

export function isTheme(value: unknown): value is Theme {
  return value === 'dark' || value === 'light';
}

export function getThemeChoice(): ThemeChoice {
  if (typeof window === 'undefined') return 'system';
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isTheme(raw) ? raw : 'system';
  } catch {
    return 'system';
  }
}

/** The device's theme: dark when it asks for dark, otherwise light. */
export function getSystemTheme(): Theme {
  if (typeof window === 'undefined' || !window.matchMedia) return DEFAULT_THEME;
  return window.matchMedia(SYSTEM_DARK_QUERY).matches ? 'dark' : DEFAULT_THEME;
}

/** The theme to show: the visitor's choice, or the device's. */
export function getStoredTheme(): Theme {
  const choice = getThemeChoice();
  return choice === 'system' ? getSystemTheme() : choice;
}

export function setStoredTheme(choice: ThemeChoice): void {
  if (typeof window === 'undefined') return;
  try {
    if (choice === 'system') window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    // localStorage can throw in private modes; ignore.
  }
}

let themeFadeTimer: ReturnType<typeof setTimeout> | undefined;

export function applyTheme(theme: Theme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  // A real switch (not ThemeSync re-applying the same theme on mount) eases
  // every colour across to the new theme instead of swapping in one frame:
  // `data-theme-fade` turns on a colour transition for everything
  // (motion.css, "Theme switch") just long enough to cover it. Skipped for
  // reduced motion, which this module reads off the attribute directly.
  if (root.dataset.theme !== theme && root.getAttribute('data-reduce-motion') !== 'true') {
    root.setAttribute('data-theme-fade', '');
    clearTimeout(themeFadeTimer);
    themeFadeTimer = setTimeout(() => root.removeAttribute('data-theme-fade'), 400);
  }
  root.dataset.theme = theme;
}

/**
 * Inline script body, stringified for injection into <head>. Runs before
 * React hydrates so the theme is applied without a flash: the saved choice,
 * or else the device's setting (as A11Y_INIT_SCRIPT does for motion and
 * contrast), or else the default when neither can be read.
 */
export const THEME_INIT_SCRIPT = `(function(){var d=document.documentElement;try{var t=localStorage.getItem('${THEME_STORAGE_KEY}');if(t!=='dark'&&t!=='light')t=window.matchMedia&&window.matchMedia('${SYSTEM_DARK_QUERY}').matches?'dark':'${DEFAULT_THEME}';d.setAttribute('data-theme',t);}catch(e){d.setAttribute('data-theme','${DEFAULT_THEME}');}})();`;
