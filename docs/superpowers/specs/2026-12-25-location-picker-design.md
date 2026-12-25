# Location picker and ordering for someone else

Status: draft for approval · 2026-12-25

## Why

Patients want to choose where MedFinder looks for pharmacies and where an order goes, the way Bolt Food does it: drag a map under a fixed pin, or search for a place, or pick a saved one. Patients also order medicine for relatives who can't get to a pharmacy (a parent in another town), so an order can be for someone else, delivered to them.

Success: a patient in Accra can pick "Mum, Kumasi Adum" in a few taps, see pharmacies near her, order and pay, and the pharmacy calls Mum, not the patient.

## Goals

1. **One location picker**, used everywhere a place is chosen: the Home header ("Showing pharmacies near ▾"), the checkout delivery address, saved addresses, and an order for someone else.
2. **Google Maps** for the map, place search and the address under the pin.
3. **Order for someone else**: their name and phone; the pharmacy sees and calls them.
4. **Delivery-area check**: a delivery outside the pharmacy's delivery radius is refused with a clear message.
5. **Directions in the patient's choice of app**: Google Maps, Apple Maps (iPhone), Waze.

## Non-goals

- A tracking link for the person receiving (the patient shares the order code themselves). Later, with SMS.
- Ghana Post GPS digital addresses (no public lookup).
- Delivery fees by distance, live rider tracking, the riders app (a later phase).
- Changing how pharmacy locations are set in the portal.

## Anti-goals

- Google learning who searches: patients' searches go through our server, never with their name, phone or account.
- A patient blocked from ordering because a lookup failed: if Google is down or a key is missing, the patient can still type an address and use their phone's location.
- A new app crash: the Android map only shows when the build has a key (today's rule in `PharmacyMap.tsx`).

## Approaches

1. **Google Maps (chosen by the owner).** Google map in the app and on the web, Google Places for search, Google Geocoding for the address under the pin. Best coverage of Ghana (shops, landmarks, junctions, Plus Codes). Needs a Google Cloud account with billing and three keys. Free at today's size (Google's free monthly allowance per service), a few dollars per thousand beyond it.
2. **OpenStreetMap with a search provider (LocationIQ/MapTiler).** No Google account, but many Ghanaian streets and places are missing, so people end up dragging the pin. Not chosen.

## What the patient sees

### The picker (full screen)

```
┌──────────────────────────────────┐
│ ←  🔍 Search street, area, place │
├──────────────────────────────────┤
│          (map you drag)          │
│                📍                 │
│                        [◎]       │
├──────────────────────────────────┤
│ 10 Oxford St, Osu, Accra         │
│ [ Confirm location ]             │
└──────────────────────────────────┘
```

- Opens centred on the current choice. The pin stays in the middle; moving the map updates the address line underneath (looked up when the map stops moving).
- **Search**: typing 3 or more letters shows up to 5 suggestions from Google, near the current map position and limited to Ghana. Picking one moves the map there.
- Before typing, the search list shows **Use my current location**, the patient's **saved addresses** (with a pin) and the **last 5 places** picked on this phone.
- **◎** jumps to the phone's location (asks for permission the first time).
- **Confirm location** returns `{ lat, lng, address, label }` to whoever opened the picker. Saved addresses get an extra field: a label (Home, Work, or anything).
- **Without a map** (Android build without a key, or the map fails to load): the same screen shows only search, current location and saved places — no map, no dragging. Without the search key too, the patient types an address and the phone's location is used.

### Home header

- Shows the chosen place: **Current location**, a saved address's label ("Home"), or the picked place's short name ("Adum, Kumasi"). Tapping it opens the picker.
- The choice drives pharmacy lists, distances and search on every tab, and is remembered on the phone until changed. A brand-new install starts with the phone's location, as today.
- Signed-out patients can use the picker too (they can browse today).

### Checkout

- **Who is this for?** · **Me** · **Someone else**. Someone else asks for **Their name** and **Their phone number** (Ghana number, same check as sign-up). The last 5 people are offered again on this phone.
- **Delivery**: shows the place chosen in the header with **Change** (opens the picker), plus a text box **"House number, landmark or directions for the rider"**. Delivery needs a pin; pickup doesn't.
- If the pin is outside the pharmacy's delivery radius: "Adom Pharmacy doesn't deliver that far (12 km away, it delivers up to 8 km). Choose pickup or another pharmacy." The Delivery choice is shown greyed out with that reason; the server checks again when the order is placed.
- **Pickup for someone else** is allowed: the pharmacy sees who will collect.
- Payment is unchanged: pay in the app, or cash on delivery where the rider collects cash (the person receiving can pay the rider).

### Pharmacy portal

- Orders for someone else show **For: Ama Mensah · 024 123 4567** with Call / WhatsApp / SMS for that number, and underneath **Ordered by Kofi Boateng · 020 …**.
- The delivery map link uses the order's pin (as today).

### Directions

- Every **Directions** button opens a small choice: **Google Maps**, **Apple Maps** (iPhone only), **Waze**. The web app opens Google Maps directly.

## Rules

- The pin for delivery is what the patient confirmed in the picker; it is stored on the order (`delivery_lat/lng`, existing columns). Old apps that send no pin still work and skip the radius check.
- Radius check: straight-line distance from the pharmacy to the delivery pin; skipped when the pharmacy has no location or no radius set (radius 0 or empty means "no limit").
- Recipient name 2–60 characters; phone must be a valid Ghana number. "Me" sends nothing extra.
- Saved addresses without a pin get one the first time the patient picks them and confirms in the picker.

## Privacy

- Place searches, place look-ups and "address under the pin" requests go from the app to **our server**, which asks Google with our key. Google receives the typed text or the coordinates, never the patient's identity. Our server does not store search text.
- The map itself loads directly from Google on the phone or browser, as any Google map does, so Google sees the device's internet address.
- The recipient's name and phone are shared only with that order's pharmacy, are part of the patient's data download, and are removed when the patient deletes their account (with the rest of the order's personal details).
- Privacy Policy: a Google Maps row in the third-party table and a short "Ordering for someone else" paragraph (tell the person you're ordering for that you're sharing their number with the pharmacy). Policy version moves to the release date, so everyone accepts once.

## How it's built (decided)

- **Server**: three new public endpoints under `/api/places`, rate-limited per device/IP and with a short cache, using a server key from Render: suggestions (Places API (New) Autocomplete, region Ghana, biased to the map position, with a session token so a search and its pick count as one), place details (location and address only), and address-under-the-pin (Geocoding API reverse lookup). Without a key they answer "Place search isn't available yet" and the app falls back.
- **Web map key** comes from the server's public config (so no rebuild is needed when it's set); it's a browser key, restricted to the MedFinder website, so it is safe to show.
- **App map**: react-native-maps (already in the app), Google on Android, Apple's map on iPhone. On the web, Google's JavaScript map replaces today's OpenStreetMap embed in the picker.
- **Orders**: two new columns, `recipient_name` and `recipient_phone` (empty means the patient).
- The location choice and recent places live on the phone only.

## What the owner does

1. Google Cloud: create a project, turn on billing, enable **Places API (New)**, **Geocoding API**, **Maps SDK for Android** and **Maps JavaScript API**.
2. Create three keys:
   - **Server key** (limit it to Places API (New) and Geocoding API) → Render as `GOOGLE_MAPS_SERVER_KEY`.
   - **Web key** (limit it to websites `christosdaniel.github.io/*` and to Maps JavaScript API) → Render as `GOOGLE_MAPS_WEB_KEY`.
   - **Android key** (limit it to the app `gh.medfinder.app` with the build's SHA-1, and to Maps SDK for Android) → GitHub secret `GOOGLE_MAPS_ANDROID_KEY` (the APK build already reads it).
3. Optionally set a monthly budget alert in Google Cloud.
4. Install the new APK when it's built (the map is a native change).

## Left to the builder

- Exact debounce timing, cache length and rate-limit numbers (keep Google usage inside the free allowance at today's size).
- Picker layout details, icons and empty-state copy, within the sketch above.
- How the Directions choice is presented (sheet or alert).
