# Location Picker and Ordering for Someone Else Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Bolt-style Google Maps location picker used for the Home header, checkout, saved addresses and orders for someone else; orders can be for another person; deliveries outside a pharmacy's radius are refused; Directions offers Google Maps / Apple Maps / Waze.

**Architecture:** A new backend module `modules/places` wraps Google (Places API (New) + Geocoding) behind three public, rate-limited, cached endpoints using a server key; the app never calls Google's search directly. Orders gain `recipient_name`/`recipient_phone` and a server-side radius check. The app gets one picker screen (`app/location.tsx`) opened through a promise helper, a native map (react-native-maps) and a web map (Google Maps JavaScript, key from `/api/config`).

**Tech Stack:** Node 22 ESM, Express 5, pg/PGlite, node:test; Expo 58 / React Native 0.88, expo-router, react-native-maps 1.29, expo-location; React + Vite portals.

**Spec:** `docs/superpowers/specs/2026-12-25-location-picker-design.md`

## Global Constraints

- Google is reached only from the server for search, place look-up and address-under-the-pin; requests carry no patient identity and the server does not log or store search text.
- Env vars: `GOOGLE_MAPS_SERVER_KEY` (server), `GOOGLE_MAPS_WEB_KEY` (public browser key, served in `/api/config` as `mapsWebKey`), Android key stays the existing GitHub secret `GOOGLE_MAPS_ANDROID_KEY` (`extra.androidMaps`).
- Without a server key, `/api/places/*` answers 503 "Place search isn't available yet"; Google failures answer 502 "Place search isn't responding. Type the address instead." The app falls back to typing an address plus the phone's location — never blocks ordering.
- Suggestions: 3+ letters, up to 5, `includedRegionCodes: ['gh']`, biased to the map position (50 km circle), with a session token.
- The Android map renders only when `extra.androidMaps` is true (existing rule in `components/PharmacyMap.tsx`).
- Recipient name 2–60 characters; phone normalized with `normalizePhone` and checked with `PHONE_RE`. Both or neither.
- Radius check: straight-line `distanceKm` from pharmacy to delivery pin; skipped when the order has no pin, the pharmacy has no location, or `delivery_radius_km` is 0/null.
- Copy (exact): "Showing pharmacies near", "Use my current location", "Confirm location", "Search street, area, place", "Who is this for?", "Me", "Someone else", "Their name", "Their phone number", "House number, landmark or directions for the rider", "For: {name} · {phone}", "Ordered by {name} · {phone}", "{Pharmacy} doesn't deliver that far ({d} km away, it delivers up to {r} km). Choose pickup or another pharmacy."
- The chosen place (`mf_place`), recent places (`mf_recent_places`, 5) and recent recipients (`mf_recipients`, 5) live on the device only.
- `POLICY_VERSION` becomes `'2026-12-25.2'` (today's version string is already used; consent compares by equality).
- Old apps (no pin, no recipient) keep working unchanged.

## Review Focus

1. Google answers an error or quota-exceeded mid-search → the picker shows "Search isn't working right now. Type the address below." and checkout still places the order with a typed address.
2. Address under the pin has no result (rural pin) → the picker shows "Unnamed place. Add directions at checkout." and Confirm still works.
3. A recipient phone typed as "024 123 4567" is accepted and stored as +233241234567; "12345" is refused with "Enter a valid Ghana phone number for them".
4. A pharmacy with `delivery_radius_km` 0 or null accepts deliveries at any distance.
5. The rate-limit bucket for place details can't be bypassed by changing the place id (id is a query parameter, not a path segment).

Each line has a test in the owning task (Tasks 1, 2 and 4).

---

### Task 1: Places module (server)

**Files:**
- Create: `backend/src/modules/places/google.js`, `backend/src/modules/places/places.service.js`, `backend/src/modules/places/places.routes.js`, `backend/src/modules/places/index.js`
- Modify: `backend/src/config.js`, `backend/src/app.js`, `backend/src/routes/public.js` (`/config` adds `mapsWebKey`), `render.yaml`
- Test: `backend/test/places.test.js`

**Interfaces:**
- Produces: `googlePlaces({ key, fetch }) → { suggest({ q, lat, lng, session }) → [{ placeId, main, secondary }], details({ id, session }) → { lat, lng, address, name }, reverse({ lat, lng }) → { address: string|null, short: string|null } }`
- Produces: `createPlacesService({ getClient }) ` with a 10-minute in-memory cache (max 500 entries; reverse keyed on coords rounded to 5 decimals) and `setPlacesFetch(fn)` exported from `index.js` for tests.
- Produces routes (public, each `rateLimit({ windowMs: 60_000, max: 60 })`): `GET /api/places/suggest?q=&lat=&lng=&session=` → `{ suggestions }`; `GET /api/places/details?id=&session=` → `{ place }`; `GET /api/places/reverse?lat=&lng=` → `{ address, short }`.
- Produces: `/api/config` field `mapsWebKey: string | null`.

Google calls (exact):
- Suggest: `POST https://places.googleapis.com/v1/places:autocomplete`, header `X-Goog-Api-Key`, body `{ input, sessionToken, includedRegionCodes: ['gh'], languageCode: 'en', locationBias: { circle: { center: { latitude, longitude }, radius: 50000 } } }` (bias only when lat/lng given). Map `suggestions[].placePrediction` → `placeId`, `structuredFormat.mainText.text`, `structuredFormat.secondaryText?.text ?? ''`; first 5.
- Details: `GET https://places.googleapis.com/v1/places/{id}?sessionToken=…&languageCode=en`, headers `X-Goog-Api-Key`, `X-Goog-FieldMask: location,formattedAddress,displayName`.
- Reverse: `GET https://maps.googleapis.com/maps/api/geocode/json?latlng={lat},{lng}&language=en&region=gh&key=…`; `status: 'ZERO_RESULTS'` → `{ address: null, short: null }`; `short` = first of `neighborhood`, `sublocality`, `locality` long names joined with the `locality` (e.g. "Adum, Kumasi").

- [ ] **Step 1: Write the failing tests** in `backend/test/places.test.js` (fake fetch records calls and returns canned Google JSON):
  - `suggest returns up to 5 Ghana suggestions and sends no identity`: 7 predictions in → 5 out with `{ placeId, main, secondary }`; the recorded request body has `includedRegionCodes: ['gh']`, the session token and the circle centre; no `Authorization` header and no patient fields in the body; the request works without a sign-in token.
  - `details returns location and address`: → `{ place: { lat: 6.69, lng: -1.62, address: 'Adum, Kumasi, Ghana', name: 'Adum' } }`, request has the field mask header.
  - `reverse returns a short name; no result gives nulls`: canned result → `short: 'Adum, Kumasi'`; `ZERO_RESULTS` → `{ address: null, short: null }` with status 200.
  - `repeated searches are cached`: same q/lat/lng twice → fake fetch called once.
  - `bad input is refused`: `q='ab'` → 400; `lat=200` → 400; `session` with spaces → 400.
  - `without a key place search says it isn't available`: client unset → 503 "Place search isn't available yet".
  - `a Google error says to type the address`: fake fetch answers 429 → 502 "Place search isn't responding. Type the address instead."
  - `details id is a query parameter so one rate-limit bucket covers all ids` (Review Focus 5): with rate limiting enabled for this test (`process.env.RATE_LIMIT_DISABLED` cleared and restored), 61 requests with different `id` values → the 61st is 429.
  - `config serves the web map key`: `GET /api/config` → `mapsWebKey` equals the configured test value.

- [ ] **Step 2: Run** `node --test test/places.test.js` (from `backend/`). Expected: FAIL (module missing).

- [ ] **Step 3: Implement** the four module files, `config.googleMaps = { serverKey: process.env.GOOGLE_MAPS_SERVER_KEY || '', webKey: process.env.GOOGLE_MAPS_WEB_KEY || '' }`, mount `app.use('/api/places', placesRoutes(...))` before the `/api` 404, add `mapsWebKey` to `/config`, add both vars to `render.yaml` with `sync: false`. Validation: `q` 3–100 chars; `lat` −90..90, `lng` −180..180; `session` `/^[A-Za-z0-9-]{1,64}$/`; `id` `/^[A-Za-z0-9_-]{1,300}$/`. Non-2xx from Google → `HttpError(502, …)`.

- [ ] **Step 4: Run** `node --test test/places.test.js`. Expected: PASS. Then `npm test -w backend` → all pass.

- [ ] **Step 5: Commit** `places: Google search through our server`.

### Task 2: Orders for someone else and the delivery-area check (server)

**Files:**
- Modify: `backend/src/schema.js` (after the payments ALTERs: `ALTER TABLE orders ADD COLUMN IF NOT EXISTS recipient_name TEXT; … recipient_phone TEXT;`), `backend/src/routes/patient.js` (order rules + checks + INSERT), `backend/src/routes/orders-common.js` (serializer), `backend/src/routes/public.js` (pharmacy summary adds `deliveryRadiusKm`), `backend/src/modules/privacy/privacy.service.js` (deletion clears recipient fields)
- Test: `backend/test/recipient.test.js`

**Interfaces:**
- Consumes: `normalizePhone`, `PHONE_RE`, `distanceKm`, `bad` from `src/lib/http.js`.
- Produces: order body fields `recipientName?: string`, `recipientPhone?: string`; serialized order `recipient: { name: string, phone: string } | null` (patient and pharmacy views); pharmacy summary `deliveryRadiusKm: number | null`.

- [ ] **Step 1: Write the failing tests** in `backend/test/recipient.test.js`:
  - `an order for someone else stores and shows the recipient`: `recipientName: 'Ama Mensah', recipientPhone: '024 123 4567'` → 201; patient view and pharmacy `GET /pharmacy/orders/:id` both have `recipient: { name: 'Ama Mensah', phone: '+233241234567' }` (Review Focus 3).
  - `an order for me has no recipient`: → `recipient: null`.
  - `recipient needs both name and a valid phone`: name only → 400 "Enter their name and phone number"; phone `'12345'` → 400 "Enter a valid Ghana phone number for them"; name `'A'` → 400.
  - `a delivery outside the radius is refused`: pharmacy at (5.556, -0.1969) with radius 8, pin at Kumasi (6.6885, -1.6244) → 400 whose message starts "Adom Pharmacy doesn't deliver that far (" and ends "it delivers up to 8 km). Choose pickup or another pharmacy."
  - `a delivery inside the radius, or with no pin, is accepted`: pin 2 km away → 201; no pin (old app) → 201.
  - `a pharmacy with no radius delivers anywhere` (Review Focus 4): radius 0 → Kumasi pin accepted; radius null → accepted.
  - `pickup ignores the radius`: pickup with a far pin → 201.
  - `deleting the account clears recipient details`: after `DELETE` of the patient account, the order row's `recipient_name` and `recipient_phone` are null.
  - `pharmacy summary shows the delivery radius`: `GET /pharmacies/1` → `pharmacy.deliveryRadiusKm` is a number.

- [ ] **Step 2: Run** `node --test test/recipient.test.js`. Expected: FAIL.

- [ ] **Step 3: Implement.** Rules `recipientName: { max: 60 }`, `recipientPhone: { max: 30 }`; checks in the order above; distance shown with `Math.round`, radius as stored. Radius check runs only for `method === 'delivery'`.

- [ ] **Step 4: Run** `node --test test/recipient.test.js`, then `npm test -w backend`. Expected: all PASS.

- [ ] **Step 5: Commit** `orders: order for someone else, delivery area check`.

### Task 3: The picker (app)

**Files:**
- Create: `mobile/lib/places.ts`, `mobile/lib/pick.ts`, `mobile/app/location.tsx`, `mobile/components/PickerMap.tsx`, `mobile/components/PickerMap.web.tsx`
- Modify: `mobile/lib/session.tsx` (chosen place), `mobile/lib/api.ts` (types)

**Interfaces:**
- Consumes: Task 1 routes; `/api/config` `mapsWebKey`.
- Produces: `type Picked = { lat: number; lng: number; address: string; label: string }`.
- Produces: `pickLocation(opts: { title?: string; start?: { lat: number; lng: number } | null; purpose: 'home' | 'delivery' | 'address' }): Promise<Picked | null>` in `lib/pick.ts` — pushes `/location`, resolves on Confirm, `null` on back.
- Produces: `places.suggest(q, near, session)`, `places.details(id, session)`, `places.reverse(lat, lng)` in `lib/places.ts`; errors return `{ unavailable: true }` instead of throwing.
- Produces in session: `coords.source` adds `'picked'`; `coords.label?: string`; `setPlace(p: Picked | 'gps'): void` (persists `mf_place`, pushes to `mf_recent_places`), `recentPlaces: Picked[]`.
- Produces: `<PickerMap center onCenterChange(lat, lng) />` — native uses `MapView` with `PROVIDER_GOOGLE` on Android when `androidMaps`, `onRegionChangeComplete`; returns `null` when no map is available (Android without key; web without `mapsWebKey` or script load failure). Web loads `https://maps.googleapis.com/maps/api/js?key=…` once and listens to `idle`.

- [ ] **Step 1: Implement** the files. Picker screen: search box ("Search street, area, place"), debounce 350 ms, min 3 letters; before typing, list "Use my current location", saved addresses with a pin, recent places; fixed centre pin over `PickerMap`; address line from `reverse` after the map stops; "Confirm location" button. When search fails: "Search isn't working right now. Type the address below." and a text input; reverse with no result: "Unnamed place. Add directions at checkout." (Review Focus 1–2). New session token per picker opening.

- [ ] **Step 2: Run** `cd mobile && npx tsc --noEmit`. Expected: no errors.

- [ ] **Step 3: Verify in the browser** (Expo web against a local API; `page.route` stubs `/api/places/*` with canned answers and `mapsWebKey` null so the no-map layout shows): typing "Adum" shows suggestions; choosing one and Confirm resolves the promise; with `/api/places/suggest` answering 502 the fallback text and input show; screenshots light and dark.

- [ ] **Step 4: Commit** `mobile: location picker`.

### Task 4: Header, checkout, addresses and directions (app)

**Files:**
- Create: `mobile/lib/directions.ts`
- Modify: `mobile/app/(tabs)/index.tsx` (header), `mobile/app/checkout.tsx`, `mobile/app/addresses.tsx`, `mobile/app/pharmacy/[id].tsx`, `mobile/app/order/[id].tsx`, `mobile/components/PharmacyMap.tsx` (open-in-maps uses the chooser)

**Interfaces:**
- Consumes: `pickLocation`, `setPlace`, `recentPlaces`, `Picked` (Task 3); order fields and `deliveryRadiusKm` (Task 2).
- Produces: `openDirections(lat: number, lng: number, name: string): void` — iPhone: choice of Apple Maps / Google Maps / Waze; Android: Google Maps / Waze; web: Google Maps URL directly. Waze URL `https://waze.com/ul?ll={lat},{lng}&navigate=yes`.

- [ ] **Step 1: Implement.**
  - Header shows "Showing pharmacies near" over `coords.label` / "Current location" / saved label; tap → `pickLocation({ purpose: 'home' })` → `setPlace`.
  - Checkout: "Who is this for?" Me / Someone else (Their name, Their phone number, recent recipients as chips, saved to `mf_recipients` after a successful order); delivery block shows the chosen place with "Change" (`pickLocation({ purpose: 'delivery', start })`) and the input "House number, landmark or directions for the rider"; the order sends `deliveryAddress` = place address + directions text, `deliveryLat/Lng` = picked pin; Delivery chip disabled with the radius message when `distanceKm > deliveryRadiusKm > 0`; delivery requires a pin unless search is unavailable (then typed address + GPS as today).
  - Addresses: Add/Edit uses the picker for the pin and address; label field stays. Choosing a saved address that has no pin (header or checkout) opens the picker on it first, and the confirmed pin is saved to that address (`PATCH /patient/addresses/:id` with `lat`, `lng`).
  - Every Directions button calls `openDirections`.

- [ ] **Step 2: Run** `cd mobile && npx tsc --noEmit`. Expected: no errors.

- [ ] **Step 3: Verify in the browser** (stubbed places as in Task 3): header change updates the Home list and label; order for someone else places with `recipient` shown on the order page; a far pin greys out Delivery with the exact message; with places answering 503 the order still places with a typed address (Review Focus 1). Screenshots light and dark.

- [ ] **Step 4: Commit** `mobile: choose location, order for someone else, directions choice`.

### Task 5: Portals

**Files:**
- Modify: `pharmacy-web/src/api.ts`, `pharmacy-web/src/pages/Orders.tsx`, `admin-web/src/pages/Orders.tsx`

**Interfaces:**
- Consumes: serialized `recipient` (Task 2).

- [ ] **Step 1: Implement.** Pharmacy order detail: when `recipient`, the contact block shows "For: {name} · {phone}" with Call / WhatsApp / SMS on the recipient's phone, and "Ordered by {name} · {phone}" underneath; the order list row shows the recipient's name with a "for someone else" badge. Admin order detail shows both lines.

- [ ] **Step 2: Run** `npm run typecheck && npm run build -w pharmacy-web && npm run build -w admin-web`. Expected: success.

- [ ] **Step 3: Verify in the browser:** a recipient order shows both lines and the call link uses `tel:+233241234567`.

- [ ] **Step 4: Commit** `portals: orders for someone else`.

### Task 6: Policy and docs

**Files:**
- Modify: `site/privacy.html`, `backend/src/modules/privacy/policy-version.js`, `docs/ARCHITECTURE.md`, `README.md`

- [ ] **Step 1: Implement.** Privacy: Google Maps row in the third-party table ("Maps, place search and addresses" / "The text you search for and map positions, sent by our server without your name or account. The map itself loads from Google on your device."); paragraph "Ordering for someone else" (their name and phone go to that order's pharmacy only; tell them you're sharing it; included in your data download; removed if you delete your account). Version line and `POLICY_VERSION = '2026-12-25.2'`. Architecture row for `modules/places`; README: picker, someone else, directions, the three keys and where each goes.

- [ ] **Step 2: Run** `npm test -w backend`. Expected: all PASS.

- [ ] **Step 3: Commit** `docs: location picker and ordering for someone else`.

## Owner steps after merge

Google Cloud project with billing; enable Places API (New), Geocoding API, Maps SDK for Android, Maps JavaScript API; server key → Render `GOOGLE_MAPS_SERVER_KEY`; web key (referrer `christosdaniel.github.io/*`) → Render `GOOGLE_MAPS_WEB_KEY`; Android key (package `gh.medfinder.app` + SHA-1) → GitHub secret `GOOGLE_MAPS_ANDROID_KEY`; build and install the new APK.
