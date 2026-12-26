import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type Admin } from './api';
import { syncWebPush, turnOffWebPush } from '@medfinder/web-shared';

type Ctx = { admin: Admin | null; ready: boolean; signIn: (t: string, a: Admin) => void; signOut: () => void; refresh: () => void };
const AuthCtx = createContext<Ctx>(null as unknown as Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<Admin | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    api.setOnUnauthorized(() => setAdmin(null));
    if (!api.getToken()) { setReady(true); return; }
    api.get('/admin/me').then((r) => setAdmin(r.admin)).catch(() => setAdmin(null)).finally(() => setReady(true));
  }, []);
  return (
    <AuthCtx.Provider value={{
      admin, ready,
      refresh: () => { api.get('/admin/me').then((r) => setAdmin(r.admin)).catch(() => {}); },
      signIn: (t, a) => { api.setToken(t); setAdmin(a); syncWebPush(api, '/admin'); },
      // This browser stops getting this account's notifications, then the session ends.
      signOut: () => { turnOffWebPush(api, '/admin').catch(() => {}).finally(() => api.signOut('/admin/security/logout')); setAdmin(null); },
    }}>{children}</AuthCtx.Provider>
  );
}
export const useAuth = () => useContext(AuthCtx);
