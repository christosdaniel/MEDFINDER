# MedFinder architecture

MedFinder is a **modular monolith**: one API server and one database, split inside into
modules with clear boundaries. It is simple to run on one free Render service, and any
module can later move to its own service without rewriting the others.

```
patient app (Expo)  ─┐
pharmacy portal    ─┼──HTTPS──▶  Express API (Render)  ──▶  Postgres (Supabase)
admin console      ─┘                │
                                     ├──▶ Brevo (email codes)
                                     ├──▶ Gemini / Claude (health assistant)
                                     └──▶ Expo push, Wikimedia photos
```

## Code layout (`backend/src`)

| Folder | What lives there | Depends on |
|---|---|---|
| `core/` | Cross-cutting helpers with no business rules: `crypto.js` (AES-256-GCM, hashes, random tokens), `events.js` (in-process event bus) | nothing |
| `adapters/` | Outside services behind small interfaces: `email/` (Brevo, SMTP, console), `sms/` (console until a provider is chosen) | `core`, config |
| `modules/<name>/` | One business capability each: `identity`, `audit`, `files`, `privacy`, `prescriptions`, `payments`, `places` | `core`, `adapters`, other modules' public `index.js` only |
| `routes/` | Older feature routers (catalogue, orders, stock, admin screens) not yet moved into modules | modules, `lib` |
| `lib/` | Older shared helpers (images, notifications, stock import, assistant) | `db` |
| `app.js` | **Composition root**: builds the Express app, mounts routers, wires the audit subscribers | everything |
| `schema.js` | The database schema, applied at every start (idempotent) | — |

Inside a module the files follow the same layers:

```
modules/identity/
  identity.repository.js   data access only (SQL), no rules
  codes.service.js         business rules (Strategy: email or SMS channel)
  sessions.service.js
  lockout.service.js
  totp.service.js
  passwords.js             password policy + hashing
  login.js                 shared login steps used by all roles
  patient-auth.routes.js   HTTP: validate input, call services, shape the response
  pharmacy-auth.routes.js
  admin-auth.routes.js
  security.routes.js
  index.js                 wires real dependencies (repo, email adapter, bus) and exports the module's API
```

Rule: **routes → services → repositories → db**. Routes never write SQL for a module's
own tables; services never read `req`/`res`.

## Design patterns in use

| Pattern | Where | Why |
|---|---|---|
| Repository | `identity.repository.js`, `files.repository.js`, `audit.repository.js` | Keeps SQL in one place; services can be tested with fakes |
| Adapter | `adapters/email/{brevo,smtp,console}.js` | Swap email/SMS providers by setting an environment variable |
| Strategy | `codes.service.js` channel (email/SMS); `files/policies.js` per file kind | Add SMS codes, or a new document type, without touching callers |
| Observer (event bus) | `core/events.js`; services `emit('auth.login', …)`; `audit.subscribers.js` listens | Auditing (and later notifications) without coupling services to the log |
| Dependency injection | `createCodeService({ repo, email, sms, config, bus })` etc.; wired in each module's `index.js` and `app.js` | Tests pass fakes; production passes real adapters |
| Factory | `createEmailSender(config)` picks the adapter | One place decides which provider is live |
| Facade | `modules/identity/index.js` exports `identity` | Other code uses one object, not the module's internals |

## Principles

- **Single responsibility**: each service does one job (codes, sessions, lockout, TOTP).
- **Open/closed**: new email providers, file kinds and code channels are added as new
  adapters/strategies.
- **Dependency inversion**: services depend on interfaces they are given (`email.send`,
  `repo.insert…`), not on concrete providers.
- **Fail closed**: unknown file policy → deny; missing encryption key → refuse to store;
  missing email sender in production → refuse to send codes (503) rather than show them.
- **Least privilege**: a pharmacy sees a patient's details only on that patient's order;
  "not found" is returned for both missing and forbidden private files.

## Security model

| Concern | How |
|---|---|
| Sign-up / reset codes | 6 digits, hashed, 10-minute expiry, 5 tries, 5 per hour per address; emailed via Brevo; never returned by a production server |
| Passwords | bcrypt cost 12; ≥ 8 characters with letters and digits; not in a 2000-word common list; can't contain your phone or email name |
| Brute force | per-account lockout (5 wrong in 15 min → 15 min), per-IP rate limits, identical "wrong … or password" message |
| Sessions | random session id inside the JWT; row in `sessions` decides validity (sliding: patient 60 d, pharmacy 30 d, admin 12 h); revocable per device or all at once |
| Two-step login | optional TOTP (RFC 6238) for every role, 10 one-time backup codes, 5-minute single-use login challenge |
| Private files | type checked from bytes; photos re-encoded without EXIF; AES-256-GCM with `DATA_ENCRYPTION_KEY`; `Cache-Control: no-store`; every view audited |
| Transport & headers | HTTPS; `helmet` (strict CSP for the API, frame-ancestors none, nosniff); CORS allow-list; production refuses `*` and short `JWT_SECRET` |
| Audit | sign-ins, failures, lockouts, 2FA changes, password changes, file uploads/views, admin resets; never codes, passwords or file contents; kept 12 months |
| Privacy | consent version stored; data export; full deletion; retention job every 6 hours |

## Migration status

New work goes into `modules/`. Older routers move over when they are next changed.

| Area | Status |
|---|---|
| Sign-up, sign-in, codes, sessions, 2FA | `modules/identity` |
| Security log | `modules/audit` |
| Encrypted documents | `modules/files` (used by prescriptions and insurance cards) |
| Prices and discounts | `modules/pricing`: one pure function, `priceFor(item, {insured, today})`, gives the price a viewer pays (sale for everyone, or insured price for a verified card) with the struck-through normal price and a tag; public routes, the prescription matcher and order placement all use it, so the app's price is never trusted |
| Insurance cards | `modules/insurance`: one card per patient (member number encrypted, photos in `modules/files`, no pharmacy access); admins approve or reject; "expired" is worked out from the date, never stored |
| Prescriptions: saved files, pharmacy comparison, AI reading (paid plan only), pharmacist decision | `modules/prescriptions` (`reader.js` is a Strategy: AI or none) |
| Export, consent, deletion, retention | `modules/privacy` |
| Place search, place details, address under the pin | `modules/places`: our server asks Google (Places API (New) + Geocoding) with a server key, caches answers for 10 minutes and rate-limits per device; the app never sends patient identity to Google |
| Notifications on phones and browsers | `modules/push`: `notify()` writes the in-app notification, then hands it to `push.send` without waiting; one row per device in `push_devices` (unique token, tied to the session); sends through Firebase (FCM HTTP v1, only when `FIREBASE_SERVICE_ACCOUNT` is set) or Web Push (VAPID keys made on first use, private key encrypted in `settings`); 10 s timeout, one retry, gone devices removed; lock-screen text for prescriptions and insurance stays general |
| Paying in the app, payout accounts, refunds | `modules/payments`: `gateway.js` is a Strategy (Paystack, or a local stand-in outside production); refunds subscribe to `order.cancelled` (Observer); the webhook is checked against Paystack's signature on the raw body |
| Catalogue, search, pharmacies | `routes/public.js` (to move) |
| Orders | `routes/patient.js`, `routes/pharmacy.js`, `routes/orders-common.js` (order rules stay here; the prescription decision lives in `modules/prescriptions/decision.js`) |
| Stock import and sync agent | `routes/pharmacy.js`, `routes/sync.js`, `lib/stockImport.js` |
| Admin screens | `routes/admin.js` |
| Health assistant | `lib/assistant.js` |
