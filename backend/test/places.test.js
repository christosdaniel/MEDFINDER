// Place search through our server (Google Places + Geocoding); the app never sends identity to Google.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
process.env.PHOTO_LOOKUP = 'off';
process.env.RATE_LIMIT_DISABLED = '1';
process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
process.env.GOOGLE_MAPS_SERVER_KEY = 'server-test-key';
process.env.GOOGLE_MAPS_WEB_KEY = 'web-test-key';

const { createApp } = await import('../src/app.js');
const { dbReady, closeDb } = await import('../src/db.js');
const { setPlacesFetch, setPlacesKey } = await import('../src/modules/places/index.js');

let base, server;
const calls = [];
let reply = () => ({ status: 200, json: {} });
const fakeFetch = async (url, opts = {}) => {
  calls.push({ url: String(url), opts });
  const r = reply(String(url), opts);
  return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.json };
};
const get = async (path) => { const r = await fetch(base + path); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const prediction = (i) => ({ placePrediction: { placeId: `pl${i}`, text: { text: `Place ${i}, Kumasi` }, structuredFormat: { mainText: { text: `Place ${i}` }, secondaryText: { text: 'Kumasi' } } } });

before(async () => {
  await dbReady;
  setPlacesFetch(fakeFetch);
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => { server.close(); await closeDb(); });

test('suggest returns up to 5 Ghana suggestions and sends no identity', async () => {
  calls.length = 0;
  reply = () => ({ status: 200, json: { suggestions: [0, 1, 2, 3, 4, 5, 6].map(prediction) } });
  const r = await get('/places/suggest?q=Adum&lat=6.69&lng=-1.62&session=abc-123');
  assert.equal(r.status, 200);
  assert.equal(r.body.suggestions.length, 5);
  assert.deepEqual(r.body.suggestions[0], { placeId: 'pl0', main: 'Place 0', secondary: 'Kumasi' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://places.googleapis.com/v1/places:autocomplete');
  assert.equal(calls[0].opts.method, 'POST');
  assert.equal(calls[0].opts.headers['X-Goog-Api-Key'], 'server-test-key');
  assert.equal(calls[0].opts.headers.Authorization, undefined);
  const body = JSON.parse(calls[0].opts.body);
  assert.deepEqual(body.includedRegionCodes, ['gh']);
  assert.equal(body.sessionToken, 'abc-123');
  assert.equal(body.input, 'Adum');
  assert.deepEqual(body.locationBias, { circle: { center: { latitude: 6.69, longitude: -1.62 }, radius: 50000 } });
  assert.deepEqual(Object.keys(body).sort(), ['includedRegionCodes', 'input', 'languageCode', 'locationBias', 'sessionToken']);
});

test('details returns location and address', async () => {
  calls.length = 0;
  reply = () => ({ status: 200, json: { location: { latitude: 6.69, longitude: -1.62 }, formattedAddress: 'Adum, Kumasi, Ghana', displayName: { text: 'Adum' } } });
  const r = await get('/places/details?id=ChIJ_abc-1&session=abc-123');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.place, { lat: 6.69, lng: -1.62, address: 'Adum, Kumasi, Ghana', name: 'Adum' });
  assert.ok(calls[0].url.startsWith('https://places.googleapis.com/v1/places/ChIJ_abc-1?'));
  assert.ok(calls[0].url.includes('sessionToken=abc-123'));
  assert.equal(calls[0].opts.headers['X-Goog-FieldMask'], 'location,formattedAddress,displayName');
});

test('reverse returns a short name; no result gives nulls', async () => {
  reply = () => ({ status: 200, json: { status: 'OK', results: [{ formatted_address: '12 Prempeh II St, Kumasi, Ghana', address_components: [
    { long_name: '12', types: ['street_number'] }, { long_name: 'Adum', types: ['neighborhood', 'political'] }, { long_name: 'Kumasi', types: ['locality', 'political'] }] }] } });
  const r = await get('/places/reverse?lat=6.6885&lng=-1.6244');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { address: '12 Prempeh II St, Kumasi, Ghana', short: 'Adum, Kumasi' });
  assert.ok(calls.at(-1).url.startsWith('https://maps.googleapis.com/maps/api/geocode/json?latlng=6.6885,-1.6244'));
  reply = () => ({ status: 200, json: { status: 'ZERO_RESULTS', results: [] } });
  const none = await get('/places/reverse?lat=7.1&lng=-1.9');
  assert.equal(none.status, 200);
  assert.deepEqual(none.body, { address: null, short: null });
});

test('repeated searches are cached', async () => {
  calls.length = 0;
  reply = () => ({ status: 200, json: { suggestions: [prediction(1)] } });
  await get('/places/suggest?q=Osu+Oxford&lat=5.55&lng=-0.18&session=s1');
  await get('/places/suggest?q=Osu+Oxford&lat=5.55&lng=-0.18&session=s2');
  assert.equal(calls.length, 1);
});

test('bad input is refused', async () => {
  assert.equal((await get('/places/suggest?q=ab&session=s1')).status, 400);
  assert.equal((await get('/places/reverse?lat=200&lng=0')).status, 400);
  assert.equal((await get('/places/suggest?q=Adum&session=has%20space')).status, 400);
  assert.equal((await get('/places/details?id=&session=s1')).status, 400);
});

test("a Google error says to type the address", async () => {
  reply = () => ({ status: 429, json: { error: { message: 'quota' } } });
  const r = await get('/places/suggest?q=Kejetia&session=s9');
  assert.equal(r.status, 502);
  assert.equal(r.body.error, "Place search isn't responding. Type the address instead.");
});

test('details id is a query parameter so one rate-limit bucket covers all ids', async () => {
  reply = () => ({ status: 200, json: { location: { latitude: 1, longitude: 1 }, formattedAddress: 'x', displayName: { text: 'x' } } });
  delete process.env.RATE_LIMIT_DISABLED;
  try {
    const codes = [];
    for (let i = 0; i < 61; i++) codes.push((await get(`/places/details?id=rl${i}&session=s1`)).status);
    assert.ok(codes.slice(0, 60).every((c) => c === 200), 'first 60 pass');
    assert.equal(codes[60], 429);
  } finally { process.env.RATE_LIMIT_DISABLED = '1'; }
});

test('config serves the web map key', async () => {
  const r = await get('/config');
  assert.equal(r.body.mapsWebKey, 'web-test-key');
});

test("without a key place search says it isn't available", async () => {
  setPlacesKey('');
  try {
    const r = await get('/places/suggest?q=Tamale+Central&session=s1');
    assert.equal(r.status, 503);
    assert.equal(r.body.error, "Place search isn't available yet");
  } finally { setPlacesKey('server-test-key'); }
});
