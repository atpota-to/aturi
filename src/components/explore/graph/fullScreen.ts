/**
 * What the full-screen explorers share: the thread explorer
 * (ThreadExplorer.tsx) and the relationship explorer
 * (relationship/RelationshipExplorer.tsx). Each is open while the address
 * carries its hash, so Back closes it and a link can open it, and each grows
 * out of the button it was opened from and shrinks back into it (`.fx-tx`
 * in graph.css).
 */

/**
 * The box of the button an explorer opens from, as the `clip-path` it grows
 * out of and shrinks back into, or null when the button isn't on screen to
 * grow out of.
 */
export function insetOf(el: HTMLElement | null): string | null {
  const r = el?.getBoundingClientRect();
  const w = document.documentElement.clientWidth;
  const h = document.documentElement.clientHeight;
  if (!r || !r.width || r.bottom <= 0 || r.right <= 0 || r.top >= h || r.left >= w) return null;
  const px = (n: number) => `${Math.round(Math.max(0, n))}px`;
  return `inset(${px(r.top)} ${px(w - r.right)} ${px(h - r.bottom)} ${px(r.left)} round 10px)`;
}

export function subscribeHash(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}
