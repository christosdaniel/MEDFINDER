// Google Places API (New) and Geocoding, called only from our server with our key.
// Requests carry the search text or coordinates only: never who is asking.
import { HttpError } from '../../lib/http.js';

const DOWN = "Place search isn't responding. Type the address instead.";

export function googlePlaces({ key, fetch }) {
  const ask = async (url, opts) => {
    let r;
    try { r = await fetch(url, opts); } catch { throw new HttpError(502, DOWN); }
    if (!r.ok) throw new HttpError(502, DOWN);
    return r.json();
  };
  return {
    async suggest({ q, lat, lng, session }) {
      const body = { input: q, sessionToken: session, includedRegionCodes: ['gh'], languageCode: 'en' };
      if (lat != null && lng != null) body.locationBias = { circle: { center: { latitude: lat, longitude: lng }, radius: 50000 } };
      const j = await ask('https://places.googleapis.com/v1/places:autocomplete', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key }, body: JSON.stringify(body),
      });
      return (j.suggestions || []).map((s) => s.placePrediction).filter(Boolean).slice(0, 5).map((p) => ({
        placeId: p.placeId, main: p.structuredFormat?.mainText?.text ?? p.text?.text ?? '', secondary: p.structuredFormat?.secondaryText?.text ?? '',
      }));
    },
    async details({ id, session }) {
      const qs = new URLSearchParams({ sessionToken: session, languageCode: 'en' });
      const j = await ask(`https://places.googleapis.com/v1/places/${encodeURIComponent(id)}?${qs}`, {
        headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'location,formattedAddress,displayName' },
      });
      return { lat: j.location?.latitude, lng: j.location?.longitude, address: j.formattedAddress ?? '', name: j.displayName?.text ?? '' };
    },
    async reverse({ lat, lng }) {
      const qs = new URLSearchParams({ language: 'en', region: 'gh', key });
      const j = await ask(`https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&${qs}`, {});
      if (j.status === 'ZERO_RESULTS' || !j.results?.length) return { address: null, short: null };
      if (j.status && j.status !== 'OK') throw new HttpError(502, DOWN);
      const top = j.results[0];
      const comp = (t) => top.address_components?.find((c) => c.types?.includes(t))?.long_name;
      const area = comp('neighborhood') || comp('sublocality') || comp('sublocality_level_1');
      const town = comp('locality') || comp('administrative_area_level_2');
      const short = [area, town].filter((x, i, a) => x && a.indexOf(x) === i).join(', ') || null;
      return { address: top.formatted_address ?? null, short };
    },
  };
}
