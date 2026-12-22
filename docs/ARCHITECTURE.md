# MedFinder architecture

```
 Patient mobile app (Expo)          Pharmacy web app (React)        Admin console (React)
          │                                   │                               │
          └──────────── HTTPS / JSON ─────────┼───────────────────────────────┘
                                              ▼
                                MedFinder API (Express, Node 22)
                                              │
                              PostgreSQL (Supabase; PGlite locally)
                                              ▲
                Stock Sync agent ── X-Sync-Key ┘   (runs on the pharmacy's PC,
                                                    uploads Excel/CSV/Access file)
```

## API areas (`backend/src/routes`)

| Prefix | File | Auth | Purpose |
|---|---|---|---|
| `/api/config`, `/api/home`, `/api/medicines/*`, `/api/pharmacies/*` | `public.js` | none (optional patient token) | App config & feature switches, home feed, medicine search & comparison, pharmacy directory and stock |
| `/api/patient/*` | `patient.js` | patient JWT (90 days) | Sign-up + OTP, login, profile, orders, notifications, restock alerts, favourites, complaints |
| `/api/pharmacy/*` | `pharmacy.js` | pharmacy JWT (30 days) | Registration, profile & location, inventory, file import, sync key, orders, subscription |
| `/api/admin/*` | `admin.js` | admin JWT (12 hours) | Verification, patients, orders, complaints, feature switches, announcements, catalogue, settings, audit |
| `/api/sync/*` | `sync.js` | `X-Sync-Key` header | Stock Sync agent uploads |

Only pharmacies that are **approved** and whose subscription has **not expired** are visible to patients.

## Data model (`backend/src/db.js`)

- `patients`, `otp_codes`: patient accounts (bcrypt passwords, verified phone).
- `pharmacies`: details, location (lat/lng), bio, hours, delivery, approval status, subscription, sync key.
- `medicines`: shared catalogue (name + strength, unique ignoring case). Grows as pharmacies add stock.
- `inventory`: price, quantity and low-stock threshold per pharmacy per medicine.
- `orders`, `order_items`, `order_events`: orders with price snapshot and status timeline.
- `notifications`: in-app notifications for patients, pharmacies and admins.
- `restock_alerts`, `recent_searches`, `favorites`, `complaints`.
- `subscription_payments`, `import_logs`.
- `feature_flags`, `announcements`, `settings`, `audit_log`: admin controls.

## Order lifecycle

```
pending ──accept──▶ accepted ──▶ preparing ──▶ ready (pickup) ──────────▶ completed
   │                   │             │       └▶ out_for_delivery ───────▶ completed
   └─decline─▶ rejected└─cancel──────┴─▶ cancelled
patient can cancel while pending/accepted
```

Stock is deducted when the pharmacy **accepts** (so it can't be sold twice) and returned if the order is cancelled afterwards. Every change notifies the patient.

## Stock import

`backend/src/lib/stockImport.js` reads `.xlsx` (ExcelJS), `.csv` (csv-parse) and `.mdb/.accdb` (mdb-reader), detects the name / strength / price / quantity columns from common header names, splits "Paracetamol 500mg" into name + strength when there is no strength column, and upserts inventory in a transaction. `replace` mode zeroes items missing from the file. After every update, waiting restock alerts fire and low-stock notifications are sent.

## How the apps "remember" users

- Mobile: JWT stored in `expo-secure-store`; on launch the app calls `/patient/me` and goes straight to Home. The last phone number is saved to pre-fill login.
- Web apps: JWT stored in `localStorage`; a 401 response signs the user out.

## Database

PostgreSQL. Production uses Supabase (`DATABASE_URL`); local development and tests use PGlite, an embedded Postgres, so the same SQL runs everywhere. The schema (`backend/src/schema.js`) is applied on start and is idempotent. Row level security is enabled with no policies and the Supabase API roles have no privileges, so only the API (connecting as the database owner) can read the data.

## Automatic medicine photos

`backend/src/lib/photoLookup.js`. When a medicine without a picture is added (manually, by file import or by the sync agent), or on server start, it is queued. A background worker searches Wikimedia Commons slowly (one request every few seconds, honouring 429/Retry-After) and keeps only:
- real photos (JPEG/PNG/WebP, at least 300px wide; no diagrams, molecules, illustrations),
- whose title or description contains the medicine name (with a few synonyms, e.g. paracetamol/acetaminophen), not combination products,
- with a reusable licence (CC0, public domain, CC BY, CC BY-SA).

Only confident matches are attached automatically; pharmacies and admins can browse all suggestions and pick one. Imported photos store author, licence and source, and the apps show a credit line, as those licences require. Admins can switch the feature off (*App control → Automatic medicine photos*).
