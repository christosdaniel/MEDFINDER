// App-wide state: signed-in patient (remembered across launches), location,
// remote config from the admin (feature switches, announcements) and the cart.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as Location from 'expo-location';
import { api, auth, type Patient, type PharmacySummary } from './api';
import { turnOffPush } from './push';
import { getItem, setItem } from './storage';
import { usePrefs } from './prefs';
import type { Picked } from './places';

const CART_KEY = 'mf_cart';
const PLACE_KEY = 'mf_place';
const RECENT_KEY = 'mf_recent_places';

export type CartItem = { medicineId: number; name: string; strength: string; price: number; was?: number | null; tag?: 'sale' | 'insured' | null; quantity: number; imageId?: number | null; requiresPrescription?: boolean };
/** prescriptionId: a saved prescription attached to this order (optional). */
export type Cart = { pharmacy: PharmacySummary; items: CartItem[]; prescriptionId?: number | null } | null;
/** Where pharmacies are looked for. picked: chosen in the location picker (label shown in the Home header). */
export type Coords = { lat: number; lng: number; source: 'gps' | 'profile' | 'default' | 'picked'; label?: string; address?: string };

// Fallback when location is unavailable: central Accra.
const ACCRA: Coords = { lat: 5.5600, lng: -0.2057, source: 'default' };

export type AppConfig = {
  aiTestMode: boolean; policyVersion: string; privacyUrl: string; termsUrl: string; mapsWebKey: string | null;
  /** Newest Android build and its download, and the oldest version still allowed (admin setting). */
  android: { latestBuild: number; downloadUrl: string } | null; minAppVersion: string | null;
};
const DEFAULT_CONFIG: AppConfig = { aiTestMode: false, policyVersion: '', mapsWebKey: null, android: null, minAppVersion: null, privacyUrl: 'https://christosdaniel.github.io/MEDFINDER/privacy.html', termsUrl: 'https://christosdaniel.github.io/MEDFINDER/terms.html' };

type Ctx = {
  ready: boolean;
  patient: Patient | null;
  signIn: (token: string, p: Patient) => Promise<void>;
  signOut: () => Promise<void>;
  setPatient: (p: Patient) => void;
  lastPhone: string | null;
  coords: Coords;
  refreshLocation: () => Promise<void>;
  /** A place from the picker, or 'gps' to go back to the phone's location. Remembered on this phone. */
  setPlace: (p: Picked | 'gps') => void;
  recentPlaces: Picked[];
  q: string; // "?lat=..&lng=.." for API calls
  features: Record<string, boolean>;
  announcements: { id: number; title: string; body: string }[];
  supportPhone: string | null;
  config: AppConfig;
  cart: Cart;
  addToCart: (pharmacy: PharmacySummary, item: Omit<CartItem, 'quantity'>, qty?: number) => 'added' | 'replaced';
  setQty: (medicineId: number, qty: number) => void;
  clearCart: () => void;
  /** Replace the cart with these lines from one pharmacy, e.g. from prescription results. */
  startCart: (pharmacy: PharmacySummary, items: CartItem[], prescriptionId?: number | null) => void;
  setPrescription: (id: number | null) => void;
};

const SessionCtx = createContext<Ctx>(null as unknown as Ctx);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [lastPhone, setLastPhone] = useState<string | null>(null);
  const [coords, setCoords] = useState<Coords>(ACCRA);
  const [recentPlaces, setRecent] = useState<Picked[]>([]);
  const picked = useRef(false); // a chosen place wins over GPS until the patient asks for their location again
  const [features, setFeatures] = useState<Record<string, boolean>>({});
  const [announcements, setAnnouncements] = useState<Ctx['announcements']>([]);
  const [supportPhone, setSupportPhone] = useState<string | null>(null);
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const [cart, setCart] = useState<Cart>(null);
  const cartLoaded = useRef(false);
  const { adopt, setSaver } = usePrefs();
  // Preferences changed in Settings are saved on the account, so they follow the patient to a new phone.
  useEffect(() => {
    setSaver(patient ? (p) => api.patch('/patient/me', { preferences: p }) : null);
  }, [patient, setSaver]);

  const refreshLocation = useCallback(async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') return;
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      if (picked.current) return;
      setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude, source: 'gps' });
      // Remember the last location on the profile so the home feed works offline-first next time.
      if (auth.get()) api.patch('/patient/me', { lat: pos.coords.latitude, lng: pos.coords.longitude }).catch(() => {});
    } catch { /* keep fallback */ }
  }, []);

  // On launch: restore the saved token so the patient stays signed in.
  useEffect(() => {
    auth.onUnauthorized(() => setPatient(null));
    (async () => {
      setLastPhone(await getItem('mf_last_phone'));
      // Keep the cart if the app is closed or the web page is refreshed.
      try { const saved = await getItem(CART_KEY); if (saved) setCart(JSON.parse(saved)); } catch { /* ignore */ }
      cartLoaded.current = true;
      try {
        const place = await getItem(PLACE_KEY); if (place) { const p = JSON.parse(place) as Picked; picked.current = true; setCoords({ lat: p.lat, lng: p.lng, source: 'picked', label: p.label, address: p.address }); }
        const recent = await getItem(RECENT_KEY); if (recent) setRecent(JSON.parse(recent));
      } catch { /* ignore */ }
      api.get('/config?app=patient').then((c) => {
        setFeatures(c.features); setAnnouncements(c.announcements); setSupportPhone(c.settings?.supportPhone ?? null);
        setConfig({ aiTestMode: !!c.aiTestMode, policyVersion: c.policyVersion ?? '', mapsWebKey: c.mapsWebKey ?? null, privacyUrl: c.privacyUrl ?? DEFAULT_CONFIG.privacyUrl, termsUrl: c.termsUrl ?? DEFAULT_CONFIG.termsUrl,
          android: c.android ?? null, minAppVersion: c.settings?.minAppVersion ?? null });
      }).catch(() => {});
      const t = await auth.load();
      if (t) {
        try {
          const { patient: p } = await api.get('/patient/me');
          setPatient(p);
          adopt(p.preferences);
          if (p.lat && p.lng && !picked.current) setCoords({ lat: p.lat, lng: p.lng, source: 'profile' });
        } catch { /* token expired */ }
      }
      setReady(true);
      refreshLocation();
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshLocation]);

  const signIn = useCallback(async (token: string, p: Patient) => {
    await auth.set(token);
    const login = p.email || p.phone; // remembered so login is quick next time
    await setItem('mf_last_phone', login);
    setLastPhone(login);
    setPatient(p);
    adopt(p.preferences);
    if (p.lat && p.lng && coords.source === 'default') setCoords({ lat: p.lat, lng: p.lng, source: 'profile' });
    refreshLocation();
  }, [coords.source, refreshLocation, adopt]);

  const setPlace = useCallback((p: Picked | 'gps') => {
    if (p === 'gps' || p.current) {
      picked.current = false;
      setItem(PLACE_KEY, null).catch(() => {});
      if (p !== 'gps') setCoords({ lat: p.lat, lng: p.lng, source: 'gps' });
      refreshLocation();
      return;
    }
    picked.current = true;
    setCoords({ lat: p.lat, lng: p.lng, source: 'picked', label: p.label, address: p.address });
    setItem(PLACE_KEY, JSON.stringify(p)).catch(() => {});
    setRecent((list) => {
      const next = [p, ...list.filter((x) => Math.abs(x.lat - p.lat) > 1e-4 || Math.abs(x.lng - p.lng) > 1e-4)].slice(0, 5);
      setItem(RECENT_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, [refreshLocation]);

  const signOut = useCallback(async () => {
    // End the session on the server too; if offline, the token is still forgotten here.
    if (auth.get()) {
      await turnOffPush().catch(() => {}); // this phone stops getting this account's notifications
      await api.post('/patient/security/logout').catch(() => {});
    }
    await auth.set(null); setPatient(null); setCart(null);
  }, []);

  const addToCart: Ctx['addToCart'] = (pharmacy, item, qty = 1) => {
    const result: 'added' | 'replaced' = cart && cart.pharmacy.id !== pharmacy.id && cart.items.length ? 'replaced' : 'added';
    setCart((c) => {
      if (!c || c.pharmacy.id !== pharmacy.id) {
        return { pharmacy, items: [{ ...item, quantity: qty }] };
      }
      const existing = c.items.find((i) => i.medicineId === item.medicineId);
      const items = existing
        ? c.items.map((i) => (i.medicineId === item.medicineId ? { ...i, quantity: Math.min(100, i.quantity + qty) } : i))
        : [...c.items, { ...item, quantity: qty }];
      return { ...c, items };
    });
    return result;
  };
  const startCart: Ctx['startCart'] = (pharmacy, items, prescriptionId = null) => setCart(items.length ? { pharmacy, items, prescriptionId } : null);
  const setPrescription: Ctx['setPrescription'] = (id) => setCart((c) => (c ? { ...c, prescriptionId: id } : c));
  const setQty = (medicineId: number, qty: number) => setCart((c) => {
    if (!c) return c;
    const items = qty <= 0 ? c.items.filter((i) => i.medicineId !== medicineId) : c.items.map((i) => (i.medicineId === medicineId ? { ...i, quantity: Math.min(100, qty) } : i));
    return items.length ? { ...c, items } : null;
  });

  useEffect(() => { if (cartLoaded.current) setItem(CART_KEY, cart ? JSON.stringify({ ...cart, pharmacy: { ...cart.pharmacy, bio: null } }) : null).catch(() => {}); }, [cart]);

  const q = `lat=${coords.lat}&lng=${coords.lng}`;
  const value = useMemo<Ctx>(() => ({
    ready, patient, signIn, signOut, setPatient, lastPhone, coords, refreshLocation, setPlace, recentPlaces, q, features, announcements, supportPhone, config,
    cart, addToCart, setQty, clearCart: () => setCart(null), startCart, setPrescription,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [ready, patient, signIn, signOut, lastPhone, coords, refreshLocation, setPlace, recentPlaces, q, features, announcements, supportPhone, config, cart]);

  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}

export const useSession = () => useContext(SessionCtx);

/** Small data loader with refresh support. */
export function useApi<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const load = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try { setData(await api.get<T>(path)); setError(null); } catch (e: any) { setError(e.message); } finally { setLoading(false); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => { load(); }, [load]);
  return { data, error, loading, reload: load, setData };
}
