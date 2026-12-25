// Opens the location picker and waits for the patient's choice (null if they go back).
import { router } from 'expo-router';
import type { Picked } from './places';

export type PickPurpose = 'home' | 'delivery' | 'address';
let pending: ((p: Picked | null) => void) | null = null;

export function pickLocation(opts: { title?: string; start?: { lat: number; lng: number } | null; purpose: PickPurpose; addressId?: number }): Promise<Picked | null> {
  pending?.(null);
  return new Promise((resolve) => {
    pending = resolve;
    router.push({ pathname: '/location', params: {
      purpose: opts.purpose, ...(opts.title ? { title: opts.title } : {}),
      ...(opts.start ? { lat: String(opts.start.lat), lng: String(opts.start.lng) } : {}),
      ...(opts.addressId ? { addressId: String(opts.addressId) } : {}),
    } });
  });
}

/** Called by the picker screen: once with the choice, or with null when it closes. */
export function finishPick(p: Picked | null) {
  const r = pending; pending = null; r?.(p);
}
