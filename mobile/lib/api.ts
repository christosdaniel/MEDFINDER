import Constants from 'expo-constants';
import { getItem, setItem } from './storage';

// Where the API lives:
// 1. EXPO_PUBLIC_API_URL if set (see .env.example), e.g. your production server.
// 2. In development on a real phone (Expo Go), the computer running `expo start`:
//    Expo tells us its LAN address (e.g. 192.168.1.20:8081), and the API runs on port 4000 there.
// 3. Fallback from app.json (localhost, for the web build / simulators).
function devServerApi(): string | null {
  const hostUri = Constants.expoConfig?.hostUri; // "192.168.1.20:8081"
  const host = hostUri?.split(':')[0];
  if (!host || host === 'localhost' || host === '127.0.0.1' || host.endsWith('.exp.direct')) return null;
  return `http://${host}:4000/api`;
}
export const API_URL: string =
  process.env.EXPO_PUBLIC_API_URL || devServerApi() || (Constants.expoConfig?.extra as any)?.apiUrl || 'http://localhost:4000/api';

const TOKEN_KEY = 'mf_patient_token';
let token: string | null = null;
let onUnauthorized: () => void = () => {};
// Requests wait until the saved login has been read from the phone, so a
// screen opened directly (link, refresh, notification) doesn't ask the server
// before we know who is signed in.
let markLoaded: () => void = () => {};
const loaded = new Promise<void>((resolve) => { markLoaded = resolve; });

export const auth = {
  async load() {
    try { token = await getItem(TOKEN_KEY); } finally { markLoaded(); }
    return token;
  },
  async set(t: string | null) { token = t; await setItem(TOKEN_KEY, t); },
  get: () => token,
  onUnauthorized(fn: () => void) { onUnauthorized = fn; },
};

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function request<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  await loaded;
  const sent = token; // the token this request actually used
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (sent) headers.Authorization = `Bearer ${sent}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(API_URL + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'Cannot reach MedFinder. Check your internet connection and try again.');
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Only sign out if the server rejected the login we sent and it is still the current one
    // (not when a request went out before login, or after the user signed in again).
    if (res.status === 401 && sent && sent === token) { await auth.set(null); onUnauthorized(); }
    throw new ApiError(res.status, json.error || 'Something went wrong');
  }
  return json as T;
}

/** URL of a stored picture (pharmacy logo, patient photo, medicine photo). */
export const imageUrl = (id?: number | null) => (id ? `${API_URL}/images/${id}` : null);

/** Address of a private file (prescription); send the login token with it (see PrivateImage). */
export const privateFileUrl = (id: string) => `${API_URL}/files/${id}`;

/**
 * Upload a picked photo or document. On phones we send the file URI; on the web build, the File itself.
 * `field` is the form field the server expects ('image' for pictures, 'file' for private files).
 */
export type UploadAsset = { uri: string; file?: File | null; mimeType?: string | null; fileName?: string | null; name?: string | null };
function uploadImage<T = any>(path: string, asset: UploadAsset, field = 'image', extra: Record<string, string> = {}): Promise<T> {
  return uploadFiles<T>(path, { [field]: asset }, extra);
}

/** Upload several picked files at once, each under its own form field. */
async function uploadFiles<T = any>(path: string, assets: Record<string, UploadAsset>, extra: Record<string, string> = {}): Promise<T> {
  const fd = new FormData();
  for (const [field, asset] of Object.entries(assets)) {
    if (asset.file) fd.append(field, asset.file);
    else fd.append(field, { uri: asset.uri, name: asset.fileName || asset.name || 'photo.jpg', type: asset.mimeType || 'image/jpeg' } as any);
  }
  for (const [k, v] of Object.entries(extra)) fd.append(k, v);
  await loaded;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  let res: Response;
  try { res = await fetch(API_URL + path, { method: 'POST', headers, body: fd }); }
  catch { throw new ApiError(0, 'Cannot reach MedFinder. Check your internet connection and try again.'); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, json.error || 'Upload failed');
  return json as T;
}

export const api = {
  upload: uploadImage,
  uploadFiles,
  get: <T = any>(p: string) => request<T>('GET', p),
  post: <T = any>(p: string, b: unknown = {}) => request<T>('POST', p, b),
  patch: <T = any>(p: string, b: unknown = {}) => request<T>('PATCH', p, b),
  put: <T = any>(p: string, b: unknown = {}) => request<T>('PUT', p, b),
  del: <T = any>(p: string, b?: unknown) => request<T>('DELETE', p, b),
};

// ----- Types -----
export type Patient = {
  id: number; firstName: string; lastName: string; phone: string; email: string | null; age: number | null;
  address: string | null; lat: number | null; lng: number | null; phoneVerified: boolean; createdAt: string; avatarImageId: number | null;
  emailVerified?: boolean; emailMissing?: boolean; passwordWeak?: boolean; twoFactor?: boolean; consentNeeded?: boolean;
  preferences?: Partial<import('./prefs').Prefs>;
};
export type SavedAddress = { id: number; label: string; address: string; lat: number | null; lng: number | null; isDefault: boolean };
export type PharmacySummary = {
  id: number; name: string; address: string; area: string | null; city: string; region: string; phone: string; whatsapp: string | null;
  lat: number | null; lng: number | null; bio: string | null; openingHours: string | null; offersDelivery: boolean; deliveryFee: number; deliveryRadiusKm?: number | null;
  distanceKm: number | null; logoImageId: number | null; coverImageId?: number | null; brandColor?: string | null;
};
export type MedicineSummary = {
  id: number; name: string; strength: string; form: string | null; category: string | null;
  pharmacies?: number; minPrice?: number | null; requiresPrescription?: boolean; imageId?: number | null; imageCredit?: string | null;
};
/** A price as this patient pays it: `was` is the normal price when discounted; `insuredPrice` is
 * the lower price a verified insurance card would unlock (shown as a hint). */
export type PriceInfo = { price: number; was?: number | null; tag?: 'sale' | 'insured' | null; insuredPrice?: number | null };
export type InsuranceCard = {
  insurer: string; memberNumber: string; expiresOn: string; status: 'pending' | 'verified' | 'rejected' | 'expired';
  reason: string | null; frontFileId: string; backFileId: string | null; createdAt: string;
};
export type StockLine = PriceInfo & {
  inventoryId: number; medicine: MedicineSummary; price: number; stock: 'Available' | 'Low stock' | 'Out of stock'; updatedAt?: string; imageId?: number | null; imageCredit?: string | null;
};
/** A saved prescription (the file is private: open it with <PrivateImage> or privateFileUrl). */
export type Rx = { id: number; fileId: string; mime: string; label: string | null; createdAt: string };
export type OrderRx = { status: 'none' | 'pending' | 'checked' | 'approved_without' | 'rejected'; reason: string | null; reasonText: string | null; checkedAt: string | null; fileId: string | null; mime: string | null; deleted: boolean };
export type MatchLine = { medicineId: number; name: string; strength: string; requiresPrescription: boolean; price: number | null; was?: number | null; tag?: 'sale' | 'insured' | null; insuredPrice?: number | null; quantity: number; available: boolean; short: boolean };
export type Match = {
  pharmacy: { id: number; name: string; area: string | null; city: string; logoImageId: number | null; offersDelivery: boolean; deliveryFee: number };
  distanceKm: number | null; hasAll: boolean; missing: number; total: number; lines: MatchLine[];
};

export type Order = {
  id: number; code: string; status: string; statusText: string; method: 'pickup' | 'delivery'; deliveryAddress: string | null; recipient?: { name: string; phone: string } | null;
  paymentMethod: 'cash' | 'momo' | 'online' | string; paymentStatus: string; paidAt?: string | null; paymentChannel?: string | null; paymentReference?: string | null; refundStatus?: 'pending' | 'refunded' | 'failed' | null;
  subtotal: number; deliveryFee: number; total: number; note: string | null; pharmacyNote: string | null;
  createdAt: string; updatedAt: string; canCancel: boolean;
  items: { medicineId: number; name: string; strength: string; unitPrice: number; listPrice?: number | null; priceTag?: 'sale' | 'insured' | null; quantity: number; imageId?: number | null; requiresPrescription?: boolean }[];
  rx?: OrderRx;
  timeline: { status: string; statusText: string; note: string | null; at: string }[];
  pharmacy: { id: number; name: string; phone: string; address: string; area: string | null; lat: number | null; lng: number | null; logoImageId?: number | null };
};
