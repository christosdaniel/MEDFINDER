import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { getItem, setItem } from './storage';
import { applyTheme } from './theme';

export type Prefs = {
  theme: 'system' | 'light' | 'dark';
  textSize: 'normal' | 'large' | 'xlarge';
  sort: 'distance' | 'price';
  method: 'pickup' | 'delivery';
};
export const DEFAULT_PREFS: Prefs = { theme: 'system', textSize: 'normal', sort: 'distance', method: 'pickup' };
const KEY = 'mf_prefs';

type Ctx = {
  prefs: Prefs;
  dark: boolean;
  loaded: boolean;
  /** Change some preferences. `save` sends them to the account (set by the session once signed in). */
  update: (p: Partial<Prefs>) => void;
  /** Take the preferences stored on the account (after sign-in). */
  adopt: (p?: Partial<Prefs> | null) => void;
  setSaver: (fn: ((p: Partial<Prefs>) => Promise<unknown>) | null) => void;
};
const PrefsContext = createContext<Ctx | null>(null);
let saver: ((p: Partial<Prefs>) => Promise<unknown>) | null = null;

export function PrefsProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    getItem(KEY).then((raw) => { if (raw) setPrefs({ ...DEFAULT_PREFS, ...JSON.parse(raw) }); }).catch(() => {}).finally(() => setLoaded(true));
  }, []);

  const dark = prefs.theme === 'dark' || (prefs.theme === 'system' && system === 'dark');
  // Switch the palette during render so every screen below draws with the new colours.
  applyTheme(dark, prefs.textSize);

  const store = (p: Prefs) => setItem(KEY, JSON.stringify(p)).catch(() => {});
  const update = useCallback((p: Partial<Prefs>) => {
    setPrefs((cur) => { const next = { ...cur, ...p }; store(next); return next; });
    saver?.(p).catch(() => {});
  }, []);
  const adopt = useCallback((p?: Partial<Prefs> | null) => {
    if (!p) return;
    setPrefs((cur) => { const next = { ...cur, ...p }; store(next); return next; });
  }, []);
  const setSaver = useCallback((fn: typeof saver) => { saver = fn; }, []);

  const value = useMemo(() => ({ prefs, dark, loaded, update, adopt, setSaver }), [prefs, dark, loaded, update, adopt, setSaver]);
  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs() {
  const c = useContext(PrefsContext);
  if (!c) throw new Error('usePrefs outside PrefsProvider');
  return c;
}
