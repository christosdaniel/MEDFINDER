// Light/dark theme and text size for the pharmacy portal. Kept on the pharmacy's account,
// and cached in this browser so the page opens in the right theme before sign-in finishes.
export type Appearance = { theme: 'system' | 'light' | 'dark'; textSize: 'normal' | 'large' | 'xlarge' };
export const DEFAULT_APPEARANCE: Appearance = { theme: 'system', textSize: 'normal' };
const KEY = 'mf_ph_appearance';
const media = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
let current: Appearance = DEFAULT_APPEARANCE;

export function cachedAppearance(): Appearance {
  try { return { ...DEFAULT_APPEARANCE, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return DEFAULT_APPEARANCE; }
}

export function applyAppearance(a: Partial<Appearance> | null | undefined) {
  current = { ...DEFAULT_APPEARANCE, ...a };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* private mode */ }
  const html = document.documentElement;
  const dark = current.theme === 'dark' || (current.theme === 'system' && !!media?.matches);
  html.classList.toggle('dark', dark);
  html.style.colorScheme = dark ? 'dark' : 'light';
  html.classList.remove('text-large', 'text-xlarge');
  if (current.textSize !== 'normal') html.classList.add(`text-${current.textSize}`);
}

// Follow the computer's own setting while "System" is chosen.
media?.addEventListener('change', () => { if (current.theme === 'system') applyAppearance(current); });
