// Place search goes through our server (it asks Google); nothing here identifies the patient.
import { api } from './api';

/** A confirmed location. current: the patient chose "Use my current location". */
export type Picked = { lat: number; lng: number; address: string; label: string; current?: boolean; noPin?: boolean };
export type Suggestion = { placeId: string; main: string; secondary: string };
type Unavailable = { unavailable: true };

/** A fresh token per picker opening, so Google counts a search and its pick as one. */
export const newSession = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export const places = {
  async suggest(q: string, near: { lat: number; lng: number } | null, session: string): Promise<Suggestion[] | Unavailable> {
    const p = new URLSearchParams({ q, session, ...(near ? { lat: near.lat.toFixed(5), lng: near.lng.toFixed(5) } : {}) });
    try { return (await api.get(`/places/suggest?${p}`)).suggestions; } catch { return { unavailable: true }; }
  },
  async details(id: string, session: string): Promise<{ lat: number; lng: number; address: string; name: string } | Unavailable> {
    try { return (await api.get(`/places/details?${new URLSearchParams({ id, session })}`)).place; } catch { return { unavailable: true }; }
  },
  async reverse(lat: number, lng: number): Promise<{ address: string | null; short: string | null } | Unavailable> {
    try { return await api.get(`/places/reverse?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`); } catch { return { unavailable: true }; }
  },
};
export const isUnavailable = (x: unknown): x is Unavailable => !!x && typeof x === 'object' && 'unavailable' in x;
