// MedFinder design tokens. Greens come from the logo; Sun is the one warm
// accent, kept for deals and banners. `green` is the brand fill (headers,
// buttons); `accent` is green used for text and icons on a surface.
const LIGHT = {
  green: '#0b4a2e',   // Forest: headers, primary buttons
  green2: '#23a455',  // Leaf: actions, "available", progress
  green3: '#1f7a4a',  // darker leaf for text links
  accent: '#0b4a2e',  // green text and icons on white or mint
  tint: '#e3f4ea',    // Mint: highlighted surfaces, selected chips
  tint2: '#f2f8f4',   // very light mint: input fields, quiet surfaces
  bg: '#ffffff',      // screen background
  surface: '#ffffff', // cards, sheets, round buttons
  frame: '#dfeee5',   // around the app on wide web screens
  white: '#ffffff',
  text: '#13231b',    // Ink
  muted: '#6b7a72',   // Stone
  placeholder: '#94a39b',
  line: '#e6ece8',
  grey: '#eef1ef',
  sun: '#f4b740',
  sunBg: '#fff4dc',
  amber: '#fff4dc',
  amberText: '#8a5a00',
  red: '#d14b2c',
  redBg: '#fdece7',
  blue: '#1d5fa5',
  blueBg: '#e8f1fb',
};
type Palette = typeof LIGHT;
const DARK: Palette = {
  green: '#17683d',
  green2: '#2fb36a',
  green3: '#6fd59a',
  accent: '#7fdca6',
  tint: '#1b3126',
  tint2: '#1b2620',
  bg: '#0d1411',
  surface: '#141d18',
  frame: '#070b09',
  white: '#ffffff',
  text: '#e7f0eb',
  muted: '#9aaca2',
  placeholder: '#6f8178',
  line: '#24322b',
  grey: '#1f2a24',
  sun: '#f4b740',
  sunBg: '#3a3016',
  amber: '#3a3016',
  amberText: '#f2c66d',
  red: '#ff8a6b',
  redBg: '#3d211b',
  blue: '#8bbcf0',
  blueBg: '#172a3f',
};

/** The live palette. Its values change in place when the theme changes, so always read
 *  colours while rendering (not into constants at the top of a file). */
export const colors: Palette = { ...LIGHT };
export let isDark = false;
/** Text size multiplier chosen in Settings. */
export let fontScale = 1;
/** Bumped on every change, so cached style sheets know to rebuild. */
export let themeVersion = 0;
export const TEXT_SCALES = { normal: 1, large: 1.15, xlarge: 1.3 } as const;

export function applyTheme(dark: boolean, textSize: keyof typeof TEXT_SCALES = 'normal') {
  const scale = TEXT_SCALES[textSize] ?? 1;
  if (dark === isDark && scale === fontScale && themeVersion > 0) return;
  Object.assign(colors, dark ? DARK : LIGHT);
  isDark = dark;
  fontScale = scale;
  themeVersion++;
}

/** Style sheet that rebuilds itself after a theme change. */
export function themed<T extends object>(make: () => T): T {
  let built = -1;
  let cache = {} as T;
  return new Proxy({} as T, {
    get(_, key) {
      if (built !== themeVersion) { cache = make(); built = themeVersion; }
      return (cache as any)[key];
    },
  });
}

export const radius = { s: 12, m: 16, l: 24, pill: 999 };
export const shadow = {
  shadowColor: '#0b4a2e',
  shadowOpacity: 0.06,
  shadowRadius: 10,
  shadowOffset: { width: 0, height: 3 },
  elevation: 1,
};
/** Figtree weights (loaded in app/_layout.tsx). Use fontFamily, not fontWeight. */
export const font = {
  regular: 'Figtree_400Regular',
  medium: 'Figtree_500Medium',
  semibold: 'Figtree_600SemiBold',
  bold: 'Figtree_700Bold',
  heavy: 'Figtree_800ExtraBold',
};
/** Rough delivery estimate from distance (prep time + riding time). */
export function eta(distanceKm?: number | null) {
  // Only for pharmacies close enough to deliver the same hour or so.
  if (distanceKm === null || distanceKm === undefined || distanceKm > 25) return null;
  const min = Math.round(10 + distanceKm * 4);
  return `${min}–${min + 10} min`;
}
/** A stable cover colour per pharmacy, from a small family of greens. */
const COVERS = ['#0b4a2e', '#13623d', '#1f7a4a', '#0f5a52', '#2a6a3a', '#145244'];
export const coverColor = (id: number) => COVERS[Math.abs(id) % COVERS.length];
export const money = (n?: number | null) => (n === null || n === undefined ? '—' : `GH₵ ${Number(n).toFixed(2)}`);
export const km = (d?: number | null) => (d === null || d === undefined ? '' : d < 1 ? `${Math.round(d * 1000)} m` : `${d.toFixed(1)} km`);

const parse = (s?: string | null) => (s ? new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z') : null);
export function timeAgo(s?: string | null) {
  const d = parse(s);
  if (!d) return '';
  const sec = Math.round((Date.now() - d.getTime()) / 1000);
  if (sec < 60) return 'just now';
  if (sec < 3600) return `${Math.floor(sec / 60)} min ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} hr ago`;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
export const fmtDateTime = (s?: string | null) =>
  parse(s)?.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) ?? '';
