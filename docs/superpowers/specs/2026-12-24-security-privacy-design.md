# MedFinder Ghana: security, privacy and system architecture (phase 1)

Status: draft for approval · 2026-12-24

## Why

MedFinder is about to hold sensitive health data: prescription photos (phase 2) and
health-insurance cards (phase 3). Before that, the system has to be safe enough that
patients can trust it: nobody can take over an account, private files never leak,
nothing is shared with third parties beyond the services needed to run the app, and
the whole system follows a clear, documented architecture so later features are
built the same way.

Agreed order of work: **1. security & privacy (this document)** → 2. prescription
upload and ordering → 3. health insurance and discounts / promos → 4. automatic
(over-the-air) app updates. Phases 2–4 get their own design documents.

## Current state (what this fixes)

| Problem today | Risk |
|---|---|
| No SMS provider is connected, so the live API returns sign-up and reset codes in the response (`EXPOSE_DEV_OTP=true`). | Anyone can register or reset a password on someone else's phone number. **Most urgent.** |
| Pictures are served publicly by sequential number (`GET /api/images/:id`). | Fine for medicine photos; prescriptions or insurance cards stored this way would leak. |
| Login tokens (JWT) can't be revoked; patients stay signed in for 90 days. | A stolen phone or token can't be signed out. No "sign out everywhere". |
| Wrong-password attempts are only limited per IP per minute. | Slow password guessing against one account is possible. |
| Minimum password length is 6; bcrypt cost 10. | Weak passwords. |
| No security headers; CORS can be `*`. | Easier browser-based attacks. |
| Pharmacies can't reset a forgotten password. | Locked-out pharmacies, support burden. |
| Audit log covers admin actions only. | No record of logins, file views, security changes. |
| No privacy policy or terms; no recorded consent. | Breaches Ghana's Data Protection Act, 2012 (Act 843) expectations. |
| AI assistant runs on Google Gemini's free tier, where prompts may be used to improve Google's products. | Conflicts with "no sharing with third parties". |

## Decisions made with the owner

- **Codes by email now, SMS later.** Patients give an email at sign-up; codes go
  there. SMS plugs into the same mechanism once a Ghana SMS company (Hubtel,
  Arkesel, mNotify) is connected.
- **Email is sent through a free email-sending service** (Brevo-style HTTPS API),
  with plain SMTP (e.g. Gmail app password) also supported.
- **Two-step login (2FA) is optional for everyone** (patients, pharmacies, admins),
  turned on in account settings. Admins get a reminder to turn it on.
- **Private files are stored encrypted inside the existing database**, separate
  from public photos.
- **Architecture: one well-organised server (modular monolith)** with layered
  modules and adapters for outside services. No microservices.
- **AI: paid, no-training plan before launch.** Gemini free tier stays for testing
  only, with a notice.
- Insurance (phase 3) is **optional** at sign-up and can be added later in account
  settings; **admins verify cards** for now; NHIS automatic verification may come
  later through an NHIA partnership.

## Goals

1. Codes are never shown in production; they're delivered by email (or SMS when set up).
2. Accounts are hard to take over: strong passwords, per-account lockout, optional
   authenticator-app 2FA with backup codes, revocable sessions.
3. A private-file service (encrypted, access-checked, logged) ready for phases 2 and 3.
4. Privacy built in: policy and terms, recorded consent, data export, account deletion
   that really removes personal data, a published list of the services that process data.
5. An audit trail of security-relevant events, visible to admins.
6. A documented architecture (`docs/ARCHITECTURE.md`) and the security/auth code
   restructured to follow it, as the model for everything after.

## Non-goals

- Prescription upload, insurance, discounts (phases 2–3); OTA updates (phase 4).
- Rewriting every existing route at once (see Architecture: migration).
- SMS sending itself (only the slot for it); paying for any service.
- Registering with Ghana's Data Protection Commission: the owner does that.
- Penetration testing by an outside firm (recommended before launch; not in scope).

## Anti-goals (would make this a failure even if it "works")

- Locking existing users out, or breaking sign-up on the live app during rollout.
- Making sign-up so heavy that patients give up (2FA stays optional; insurance optional).
- Any new third party receiving patient data that isn't listed in the privacy policy.
- Security that depends on secrets in the repository.

## Constraints

- Hosting: Render free web service (single instance, sleeps when idle) + Supabase
  Postgres + GitHub Pages for the web apps. Render's free plan may block outbound SMTP,
  which is why the HTTPS email API is the default.
- Must keep working on PGlite (tests, local dev) and Postgres (production).
- Mobile app (Expo) can't rely on cookies; web apps are static on GitHub Pages
  (no server-set headers there).
- Free tiers only, unless the owner opts in.

## Approaches considered

**Email delivery.** (A, chosen) HTTPS email API such as Brevo (free 300/day, sender
can be a verified Gmail address), plus SMTP as an alternative adapter.
(B) Gmail SMTP only: no extra account, but may be blocked on Render's free plan and
Gmail caps volume.

**Private files.** (A, chosen) New encrypted table in the existing database
(AES-256-GCM, key only in Render's environment). Nothing new to run.
(B) Supabase Storage private bucket with signed URLs: scales better for huge volumes
but adds a service, keys and access rules to secure.

**Architecture.** (A, chosen) Modular monolith: modules with request / business-rule /
data layers, adapters for outside services, an in-process event bus.
(B) Microservices: more hosting cost and moving parts with no benefit at MedFinder's size.

## Architecture (applies to all phases)

### Structure

```
backend/src/
  app.js, server.js            composition root: builds adapters + services, mounts routes
  core/                        cross-cutting, no business rules
    config, db, errors, validate, events (event bus), crypto, rateLimit, securityHeaders
  adapters/                    one interface, swappable implementations (Adapter pattern)
    email/   brevo.js, smtp.js, console.js
    sms/     console.js (+ hubtel/arkesel later)
    ai/      claude.js, gemini.js
    storage/ dbEncrypted.js (private files)
  modules/
    identity/      accounts, passwords, sessions, codes (OTP), 2FA, lockout
    privacy/       consent, data export, deletion, processors list
    audit/         security event log (subscribes to events)
    files/         private file upload/download + access policies
    ... existing areas move here over time: catalogue, inventory, orders,
        notifications, assistant, admin; later prescriptions, insurance, promotions
  routes/        (legacy, migrated module by module)
```

Each module has:
- `*.routes.js`: HTTP only: parse, validate, call the service, shape the response.
- `*.service.js`: business rules; no `req`/`res`; receives its dependencies.
- `*.repository.js`: all SQL for that module (Repository pattern).

### Patterns and principles, and where they're used

- **Layered architecture / separation of concerns:** routes → services → repositories.
- **Repository:** SQL lives only in repositories; services are testable with fakes.
- **Adapter:** email, SMS, AI, file storage, and later insurance verification and
  payments each sit behind one small interface (`send(message)`, `verify(card)`, ...).
  Swapping Brevo for SMTP, Gemini for Claude, or adding NHIS is one new file.
- **Strategy:** choosing how to deliver a code (email vs SMS) by account and settings;
  per-file-kind access policies; insurance verifier (manual now, NHIS later).
- **Observer (event bus):** services emit events (`account.registered`,
  `auth.login_failed`, `auth.2fa_enabled`, `file.viewed`, `order.placed`, ...); audit
  logging and notifications subscribe. Modules don't call each other for side effects.
- **Dependency injection via a composition root:** `app.js` builds adapters from config
  and passes them into services (factory functions, no framework). Tests inject fakes,
  as the assistant tests already do.
- **SOLID:** single responsibility per module/layer; open for new adapters without
  editing callers; small interfaces; services depend on interfaces, not vendors.
- **Security principles:** least privilege (every file and record access checked
  against the requester), defence in depth (rate limits + lockout + 2FA), secure by
  default (production never exposes codes; CORS locked), fail closed (if a policy
  can't decide, deny), data minimisation (collect and show only what's needed),
  privacy by design.

### Migration

The identity, privacy, audit and files modules are built in the new structure now,
and the patient, pharmacy and admin auth endpoints move into `identity`. The rest of
the existing code (catalogue, orders, inventory, admin pages) is moved into modules
when a later phase touches it, with tests passing at every step, so the live app
never breaks. `docs/ARCHITECTURE.md` records the structure, the rules above, and
which areas are migrated.

## Design

### 1. Sign-up and login codes

- New table `verification_codes` replaces `otp_codes` usage: `account_type`,
  `account_id` (nullable before an account exists), `channel` (email|sms),
  `destination`, `purpose` (verify_email | verify_phone | reset_password | login_2fa_email),
  `code_hash`, `expires_at`, `attempts`, `used`, `created_at`.
- Rules (kept from today, enforced in one place): 6 digits, 10-minute expiry, hashed,
  5 wrong tries then dead, a new code cancels older ones, at most 5 codes per
  destination per hour, generic responses that don't reveal whether an account exists.
- **Production never returns the code.** `EXPOSE_DEV_OTP` only works outside
  production. If no email/SMS adapter is configured in production, the server logs a
  loud warning, `/api/health` reports `"codes":"unavailable"`, and sign-up returns a
  clear "verification is temporarily unavailable" error instead of leaking codes.
- **Patients:** email becomes required at sign-up and is verified by code. Phone stays
  the login ID; login also accepts the email. Emails are unique (case-insensitive) per
  account type. Until SMS is connected the phone number itself isn't verified; it's
  shown as "not verified" and used only for pharmacies to call about an order
  (builder's call). Existing verified accounts without an
  email keep working and are asked to add one (banner in Profile).
- **Pharmacies:** email verified by code at registration (before admin review), and a
  new forgot-password flow by email code in the portal.
- **Admins:** no self-service reset (a lost admin password is reset by another admin or
  via `ADMIN_PASSWORD` on a fresh install); 2FA recommended.
- Email adapter config: `EMAIL_PROVIDER=brevo|smtp|console`, `BREVO_API_KEY`,
  `EMAIL_FROM` (verified sender), or `SMTP_HOST/PORT/USER/PASS`. Plain-text + simple
  HTML template: "Your MedFinder code is 123456. It expires in 10 minutes. If you
  didn't ask for this, ignore this email."

### 2. Passwords and lockout

- New and changed passwords: at least 8 characters, letters and numbers, not on a
  short list of common passwords, not containing the user's phone/email. Existing
  passwords keep working; users are prompted to update weak ones at next login.
- bcrypt cost 12 for new hashes (old hashes still verify).
- Per-account lockout: 5 wrong passwords in 15 minutes → locked 15 minutes, with an
  email to the owner ("someone tried to sign in"). Same generic error message whether
  the account exists or not. IP rate limits stay on top.

### 3. Sessions

- New table `sessions`: `id` (random), `account_type`, `account_id`, `device`
  (from app/user-agent, e.g. "MedFinder Android", "Chrome on Windows"), `ip`,
  `created_at`, `last_seen_at`, `revoked_at`.
- The JWT carries the session id; `requireAuth` rejects revoked sessions and updates
  `last_seen_at` at most once per 5 minutes.
- Lifetimes: patient 60 days of inactivity, pharmacy 30 days, admin 12 hours.
- Account settings: list of signed-in devices, "sign out" per device, "sign out
  everywhere". Password change/reset and enabling 2FA sign out all other sessions.

### 4. Two-step login (optional, all roles)

- Authenticator app (TOTP, RFC 6238, 30-second codes, ±1 step tolerance).
- Turn on: settings → server returns a QR code (PNG), the secret text and an
  `otpauth://` link (on a phone, "Open in authenticator app", since you can't scan your
  own screen) → user enters
  a code from the app to confirm → server shows 10 one-time backup codes once.
- Login: correct password → `{ needs2fa: true, challenge }` (challenge valid 5 minutes,
  single use) → user enters app code or a backup code → session issued. 5 wrong codes
  → challenge dead.
- Turning it off needs the password and a current code. TOTP secrets are encrypted
  (same key as private files); backup codes are hashed.
- Admins see a dismissible reminder until they turn it on. An admin can reset 2FA for
  a pharmacy or patient who lost their phone (logged).

### 5. Private files

- New table `private_files`: `id` (random UUID, not guessable), `kind`
  (prescription | insurance_card), `owner_type`, `owner_id`, `mime`, `size`,
  `iv`, `auth_tag`, `ciphertext` (bytea), `created_at`, `deleted_at`.
- Encryption: AES-256-GCM with `DATA_ENCRYPTION_KEY` (32 random bytes, base64, set in
  Render; the server refuses to store private files without it). Key id stored per row
  so the key can be rotated later.
- Uploads: JPEG, PNG, HEIC or PDF, up to 8 MB, type checked from the file's bytes, not
  its name. Photos are re-encoded to JPEG with location and camera data (EXIF) removed.
- Download: `GET /api/files/:id` with a valid session; an access policy per `kind`
  decides (owner, the pharmacy linked through an order, admins). Unknown → deny.
  Responses are `Cache-Control: no-store`. Every view is logged.
- This phase ships the service and its tests; phases 2–3 attach it to prescriptions
  and insurance cards.

### 6. Server hardening

- Security headers (helmet): HSTS, no-sniff, frame-deny, referrer policy, a strict
  content policy for API responses.
- CORS: only the GitHub Pages origin and local dev; `*` refused in production.
- JSON body limit stays 1 MB; upload limits per route.
- Errors never include stack traces or SQL in production.
- `JWT_SECRET` must be at least 32 characters in production (server refuses to start
  otherwise).
- `npm audit` in CI for the backend; dependency updates reviewed.
- Supabase: keep row-level security on with no public policies (the database is only
  reached by the API with its own credentials).

### 7. Audit log

- `audit_log` gains `actor_type`, `actor_id`, `ip`; existing admin rows keep working.
- Recorded (via event subscribers): sign-ups, logins (success/failure/lockout), password
  and email changes, 2FA on/off/reset, session revokes, private-file uploads and views,
  admin approvals/rejections, data exports, account deletions.
- No codes, passwords or file contents are ever logged.
- Admin system: Audit page gets filters (who, action, date). Kept 12 months.

### 8. Privacy

- **Privacy policy and terms**: plain-language pages on the GitHub Pages site
  (`/privacy`, `/terms`), linked from sign-up, Profile, the pharmacy portal and the
  admin system. Covers: what is collected and why, who can see it (the pharmacy you
  order from sees your name, phone and delivery address for that order only), how long
  it's kept, patient rights under Act 843 (access, correction, deletion, objection),
  security measures, contact for privacy questions, and **the list of services that
  process data**: Render (hosting), Supabase (database), the email provider, the SMS
  provider (when added), the AI provider, Expo (push notifications), GitHub Pages
  (web apps). No advertising or analytics companies; data is never sold.
- **Consent**: sign-up requires ticking "I agree to the Terms and Privacy Policy";
  `consent_version` and `consented_at` stored. When the policy version changes, users
  are asked to accept again.
- **Data export**: Profile → "Download my data" → JSON of profile, addresses, orders,
  favourites, restock alerts, and (later) prescription and insurance records.
- **Account deletion**: existing flow extended to delete private files, sessions,
  verification codes, addresses, favourites, alerts and search history; orders kept for
  the pharmacy with personal details removed (as today).
- **AI assistant**: when the AI provider isn't marked as a no-training plan
  (`AI_NO_TRAINING=true` set by the owner after upgrading), the chat screen shows "Test
  mode: don't enter real personal or health details". The privacy policy names the
  AI provider.
- **Retention**: verification codes deleted after 24 hours; revoked sessions after 30
  days; audit log 12 months.

### 9. Apps

- **Patient app:** sign-up adds email + terms checkbox; code screen says where the code
  was sent; login accepts phone or email; new Settings → Security (password, 2FA,
  devices) and Privacy (policy, download my data, delete account); 2FA code screen at
  login.
- **Pharmacy portal:** email verification at registration, forgot password, Settings →
  Security (2FA, devices), policy links.
- **Admin system:** 2FA setup + reminder, devices, audit filters, reset a user's 2FA.

## Rollout

1. Owner creates the email-service account and adds `EMAIL_PROVIDER`, `BREVO_API_KEY`,
   `EMAIL_FROM` and `DATA_ENCRYPTION_KEY` in Render **before** the deploy that turns off
   on-screen codes, so sign-up never breaks.
2. Deploy; set `EXPOSE_DEV_OTP=false`. Health check shows `"codes":"email"`.
3. New APK and web builds ship automatically.

## Testing

- Unit tests for services with fake repositories/adapters (codes, lockout, TOTP,
  sessions, policies, encryption round-trip and tamper detection).
- Flow tests over HTTP (existing `flow.test.js` style) for each auth journey on PGlite,
  including: codes never in production responses; locked account; 2FA login with app
  code and backup code; revoked session rejected; another patient/pharmacy can't open a
  private file; deletion removes personal data.
- Live smoke test after deploy with a temporary account, then delete it.

## Left to the builder

- Exact screen layouts (follow the existing app styles).
- Library choices within the decisions above (e.g. `helmet`, a TOTP library, `qrcode`).
- The common-password list size (a few thousand entries is enough).

## Owner actions outside the code

- Create the email-service account and verify the sender address.
- Register MedFinder with Ghana's Data Protection Commission.
- Contact NHIA about partner card verification (for phase 3).
- Upgrade the AI to a paid no-training plan before real patients use it.
