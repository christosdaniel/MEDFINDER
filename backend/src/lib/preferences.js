import { bad } from './http.js';

/** Brand colours a pharmacy can pick. A fixed list keeps white text readable on every one. */
export const BRAND_COLORS = {
  forest: '#0b4a2e', emerald: '#13734a', teal: '#0f5f63', ocean: '#1d5fa5',
  indigo: '#3b3f9c', plum: '#6b2f7a', berry: '#a12d4f', clay: '#9a4a1f',
};

const CHOICES = {
  theme: ['system', 'light', 'dark'],
  textSize: ['normal', 'large', 'xlarge'],
  sort: ['distance', 'price'],
  method: ['pickup', 'delivery'],
};
export const PATIENT_PREFS = ['theme', 'textSize', 'sort', 'method'];
export const PHARMACY_PREFS = ['theme', 'textSize'];
export const DEFAULT_PREFS = { theme: 'system', textSize: 'normal', sort: 'distance', method: 'pickup' };

/** Merge a partial preferences update into the saved ones, rejecting unknown values. */
export function mergePrefs(saved, update, allowed) {
  if (update === undefined) return null;
  if (!update || typeof update !== 'object' || Array.isArray(update)) throw bad('preferences must be an object');
  const out = { ...(saved || {}) };
  for (const [k, v] of Object.entries(update)) {
    if (!allowed.includes(k)) throw bad(`Unknown preference: ${k}`);
    if (!CHOICES[k].includes(v)) throw bad(`${k} must be one of: ${CHOICES[k].join(', ')}`);
    out[k] = v;
  }
  return out;
}

export const readPrefs = (stored, allowed) => {
  const p = typeof stored === 'string' ? JSON.parse(stored || '{}') : (stored || {});
  return Object.fromEntries(allowed.map((k) => [k, p[k] ?? DEFAULT_PREFS[k]]));
};
