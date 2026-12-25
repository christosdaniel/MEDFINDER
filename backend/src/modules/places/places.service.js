// Caches Google answers for 10 minutes so repeated searches don't cost twice.
import { HttpError } from '../../lib/http.js';

const TTL = 10 * 60_000;
const MAX = 500;

export function createPlacesService({ getClient }) {
  const cache = new Map();
  const cached = async (key, fn) => {
    const hit = cache.get(key);
    if (hit && hit.until > Date.now()) return hit.value;
    const value = await fn();
    if (cache.size >= MAX) cache.delete(cache.keys().next().value);
    cache.set(key, { value, until: Date.now() + TTL });
    return value;
  };
  const client = () => {
    const c = getClient();
    if (!c) throw new HttpError(503, "Place search isn't available yet");
    return c;
  };
  return {
    suggest: ({ q, lat, lng, session }) => {
      const c = client();
      return cached(`s:${q.toLowerCase()}:${lat?.toFixed(2)}:${lng?.toFixed(2)}`, () => c.suggest({ q, lat, lng, session }));
    },
    details: ({ id, session }) => { const c = client(); return cached(`d:${id}`, () => c.details({ id, session })); },
    reverse: ({ lat, lng }) => {
      const c = client();
      const la = Number(lat.toFixed(5)), ln = Number(lng.toFixed(5));
      return cached(`r:${la}:${ln}`, () => c.reverse({ lat: la, lng: ln }));
    },
  };
}
