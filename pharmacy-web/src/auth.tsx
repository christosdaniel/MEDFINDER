import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type Pharmacy } from './api';
import { syncWebPush, turnOffWebPush } from '@medfinder/web-shared';
import { applyAppearance } from './appearance';

type Ctx = {
  pharmacy: Pharmacy | null;
  ready: boolean;
  features: Record<string, boolean>;
  announcements: { id: number; title: string; body: string }[];
  signIn: (token: string, p: Pharmacy) => void;
  signOut: () => void;
  refresh: () => Promise<void>;
  setPharmacy: (p: Pharmacy) => void;
};
const AuthCtx = createContext<Ctx>(null as unknown as Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [pharmacy, setPharmacyState] = useState<Pharmacy | null>(null);
  // Every time the account is loaded or saved, take its theme and text size.
  const setPharmacy = useCallback((p: Pharmacy | null) => { setPharmacyState(p); if (p?.preferences) applyAppearance(p.preferences); }, []);
  const [ready, setReady] = useState(false);
  const [features, setFeatures] = useState<Record<string, boolean>>({});
  const [announcements, setAnnouncements] = useState<Ctx['announcements']>([]);

  const refresh = useCallback(async () => {
    if (!api.getToken()) { setPharmacy(null); return; }
    try { setPharmacy((await api.get('/pharmacy/me')).pharmacy); } catch { setPharmacy(null); }
  }, [setPharmacy]);

  useEffect(() => {
    api.setOnUnauthorized(() => setPharmacy(null));
    api.get('/config?app=pharmacy').then((c) => { setFeatures(c.features); setAnnouncements(c.announcements); }).catch(() => {});
    refresh().finally(() => setReady(true));
  }, [refresh, setPharmacy]);

  const signIn = (token: string, p: Pharmacy) => { api.setToken(token); setPharmacy(p); syncWebPush(api, '/pharmacy'); };
  // End the session on the server too, then forget it here.
  const signOut = () => { turnOffWebPush(api, '/pharmacy').catch(() => {}).finally(() => api.signOut('/pharmacy/security/logout')); setPharmacy(null); };

  return <AuthCtx.Provider value={{ pharmacy, ready, features, announcements, signIn, signOut, refresh, setPharmacy }}>{children}</AuthCtx.Provider>;
}
export const useAuth = () => useContext(AuthCtx);
