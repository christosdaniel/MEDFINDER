# Security, Privacy and Architecture (Phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make MedFinder safe to hold health data: emailed codes (never shown in production), strong passwords and lockout, revocable sessions, optional authenticator 2FA, an encrypted private-file service, an audit trail, privacy features, and a documented modular architecture.

**Architecture:** New code lives in `backend/src/core` (cross-cutting), `backend/src/adapters` (email/SMS behind interfaces) and `backend/src/modules/<name>/{name.routes,name.service,name.repository}.js`. `app.js` is the composition root that builds adapters and services and injects them. Services emit events on an in-process bus; the audit module subscribes.

**Tech Stack:** Node 22 ESM, Express 5, Postgres/PGlite, bcryptjs, jsonwebtoken, sharp, multer; new: `helmet`, `otpauth` (TOTP), `qrcode`, `nodemailer` (SMTP adapter). Expo/React Native app, Vite/React web apps.

**Spec:** `docs/superpowers/specs/2026-12-24-security-privacy-design.md`

## Global Constraints

- Codes: 6 digits, expire in 10 minutes, stored hashed, 5 wrong tries kills a code, a new code cancels older ones, at most 5 codes per destination per hour.
- Production (`NODE_ENV=production`) never returns a code in any response, whatever `EXPOSE_DEV_OTP` says.
- Passwords (new/changed): ≥ 8 chars, at least one letter and one digit, not in the common list, must not contain the account's phone digits or email local part. bcrypt cost 12.
- Lockout: 5 wrong passwords in 15 minutes → locked 15 minutes; same error text as a wrong password ("Wrong … or password").
- Session lifetimes: patient 60 days, pharmacy 30 days, admin 12 hours; `last_seen_at` written at most every 5 minutes.
- 2FA: TOTP RFC 6238, 30 s, ±1 step; 10 backup codes; login challenge valid 5 minutes, single use, 5 wrong codes kills it.
- Private files: JPEG/PNG/HEIC/PDF, ≤ 8 MB, type from bytes; photos re-encoded to JPEG without EXIF; AES-256-GCM with `DATA_ENCRYPTION_KEY` (32 bytes, base64); `Cache-Control: no-store`; unknown policy → deny.
- `JWT_SECRET` ≥ 32 chars in production or the server refuses to start. CORS `*` refused in production.
- Retention: codes deleted after 24 h; revoked/expired sessions after 30 days; audit log 12 months.
- Never log codes, passwords, secrets or file contents.
- Everything must run on PGlite (`PGLITE_DIR=memory://` in tests) and Postgres.
- Commits end with the session's Co-Authored-By / Claude-Session lines; no model names in commits.

## Review Focus

- Existing logged-in users after deploy: old tokens have no session id → API answers 401 "Session expired, please sign in again" and the apps return to login (no crash, no loop). Test in Task 5.
- Existing verified patients without an email can still log in by phone; profile reports `emailMissing: true`. Test in Task 5.
- Email typed with different case or spaces at sign-up, login, reset → same account. Test in Task 5.
- `NODE_ENV=production` with `EXPOSE_DEV_OTP=true` still never returns `devOtp`. Test in Task 4.
- Reusing a used backup code or a used 2FA challenge fails. Test in Task 4.

---

### Task 1: Core: config, crypto, events, security headers

**Files:**
- Create: `backend/src/core/crypto.js`, `backend/src/core/events.js`
- Modify: `backend/src/config.js`, `backend/src/app.js`, `backend/package.json` (add `helmet`)
- Test: `backend/test/core.test.js`

**Interfaces:**
- Produces:
  - `encrypt(plain: Buffer) -> { keyId: string, iv: Buffer, tag: Buffer, data: Buffer }`, `decrypt({keyId, iv, tag, data}) -> Buffer` (throws on tamper); `hasDataKey() -> boolean`; `randomToken(bytes = 32) -> string` (base64url); `sha256(s) -> string` (hex).
  - `createEventBus() -> { on(event, handler), emit(event, payload) }` (handlers run async, errors logged, never thrown to the emitter); `bus` singleton exported from `events.js`.
  - `config.email = { provider: 'brevo'|'smtp'|'console', brevoKey, from, smtp: {host, port, user, pass} }`, `config.dataKey` (Buffer|null), `config.isProd`, `config.aiNoTraining` (from `AI_NO_TRAINING==='true'`), `config.exposeDevOtp` (always false when `isProd`).

- [ ] **Step 1: Write failing tests** `crypto round-trips and detects tampering` (encrypt/decrypt equal; flipping one byte of `data` or `tag` makes `decrypt` throw); `event bus delivers to every subscriber and isolates failures` (two handlers, first throws, second still called; `emit` resolves); `exposeDevOtp is false in production` (import config with `NODE_ENV=production`, `EXPOSE_DEV_OTP=true`, `JWT_SECRET` 40 chars → `false`).
- [ ] **Step 2: Run** `npm test -w backend` → new tests FAIL (modules missing).
- [ ] **Step 3: Implement** `crypto.js` with `node:crypto` `aes-256-gcm` (12-byte IV); key from `config.dataKey`, `keyId` = first 8 hex of `sha256(key)`. `events.js` as specified. Config: production throws if `JWT_SECRET` shorter than 32 or `CORS_ORIGINS` includes `*`. `app.js`: replace the manual header middleware with `helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }, crossOriginResourcePolicy: { policy: 'cross-origin' } })` (images must still load in the apps); error handler keeps hiding 500 details.
- [ ] **Step 4: Run** `npm test -w backend` → all PASS (existing 25 + new).
- [ ] **Step 5: Commit** `core: config hardening, crypto, event bus, helmet`.

### Task 2: Adapters: email, SMS, code delivery

**Files:**
- Create: `backend/src/adapters/email/{index.js,brevo.js,smtp.js,console.js}`, `backend/src/adapters/sms/{index.js,console.js}`
- Delete usage of: `backend/src/lib/sms.js` (keep file as re-export of the SMS adapter until all callers move)
- Modify: `backend/package.json` (add `nodemailer`)
- Test: `backend/test/adapters.test.js`

**Interfaces:**
- Produces:
  - `createEmailSender(config, { fetch = globalThis.fetch } = {}) -> { name: string, send({ to, subject, text, html }) -> Promise<void> }` (throws `Error('Email not sent: …')` on provider failure). `brevo` POSTs `https://api.brevo.com/v3/smtp/email` with header `api-key` and body `{ sender: { email: from, name: 'MedFinder Ghana' }, to: [{ email: to }], subject, textContent, htmlContent }`.
  - `createSmsSender(config) -> { name, available: boolean, send({ to, text }) }` (console: `available` false in production).
  - `codeMessage(code) -> { subject, text, html }` with text exactly: `Your MedFinder code is ${code}. It expires in 10 minutes. If you didn't ask for this, ignore this email.`

- [ ] **Step 1: Write failing tests** `brevo adapter sends the right request` (fake fetch records URL, `api-key` header and JSON body as above; non-2xx → rejects); `console adapter logs without the code in production` (with `isProd` true, logged line contains the recipient but not the 6 digits).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the adapters; `smtp.js` uses `nodemailer.createTransport({ host, port, secure: port === 465, auth })`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `adapters: email (Brevo/SMTP/console) and SMS senders`.

### Task 3: Schema for identity, files, privacy, audit

**Files:**
- Modify: `backend/src/schema.js`
- Test: `backend/test/flow.test.js` (existing suite must stay green), `backend/test/schema.test.js`

**Interfaces:**
- Produces tables/columns (all `IF NOT EXISTS`, safe to rerun):
  - `verification_codes (id SERIAL PK, account_type TEXT NOT NULL, account_id INTEGER, channel TEXT NOT NULL, destination TEXT NOT NULL, purpose TEXT NOT NULL, code_hash TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT now())` + index `(destination, purpose)`.
  - `sessions (id TEXT PK, account_type TEXT NOT NULL, account_id INTEGER NOT NULL, device TEXT, ip TEXT, created_at, last_seen_at, expires_at TIMESTAMPTZ NOT NULL, revoked_at TIMESTAMPTZ)` + index `(account_type, account_id)`.
  - `login_challenges (id TEXT PK, account_type, account_id, device, ip, attempts INTEGER DEFAULT 0, used INTEGER DEFAULT 0, expires_at, created_at)`.
  - `private_files (id TEXT PK, kind TEXT NOT NULL, owner_type TEXT NOT NULL, owner_id INTEGER NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, key_id TEXT NOT NULL, iv BYTEA NOT NULL, auth_tag BYTEA NOT NULL, ciphertext BYTEA NOT NULL, created_at, deleted_at)`.
  - On `patients`, `pharmacies`, `admins`: `email_verified INTEGER DEFAULT 0`, `failed_logins INTEGER DEFAULT 0`, `first_failed_at TIMESTAMPTZ`, `locked_until TIMESTAMPTZ`, `totp_secret_enc TEXT`, `totp_enabled INTEGER DEFAULT 0`, `backup_codes TEXT` (JSON array of hashes), `password_weak INTEGER DEFAULT 0`; on `patients` and `pharmacies` also `consent_version TEXT`, `consented_at TIMESTAMPTZ`.
  - Unique index `lower(email)` on `patients` where `email IS NOT NULL`.
  - `audit_log` gains `actor_type TEXT`, `actor_id INTEGER`, `ip TEXT`.
  - Existing pharmacies and admins are marked `email_verified = 1` (one-time `UPDATE … WHERE email_verified = 0 AND created_at < <this release>` guarded by a settings key `migration_email_verified_v1`).

- [ ] **Step 1: Write failing test** `schema has the phase-1 tables and columns` (query `information_schema.columns` for each new table/column listed; rerunning `initSchema()` twice doesn't throw).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** in `schema.js`.
- [ ] **Step 4: Run** full suite → PASS.
- [ ] **Step 5: Commit** `schema: verification codes, sessions, 2FA, private files, consent, audit actors`.

### Task 4: Identity services (codes, passwords, lockout, sessions, 2FA)

**Files:**
- Create: `backend/src/modules/identity/{codes.service.js,passwords.js,lockout.service.js,sessions.service.js,totp.service.js,identity.repository.js}`, `backend/src/modules/identity/common-passwords.txt` (≈ 2,000 entries)
- Modify: `backend/src/lib/auth.js` (`signToken` and `requireAuth` delegate to sessions), `backend/package.json` (`otpauth`, `qrcode`)
- Test: `backend/test/identity.test.js`

**Interfaces:**
- Consumes: Task 1 crypto/events/config, Task 2 senders, Task 3 tables.
- Produces:
  - `createCodeService({ repo, email, sms, config, bus })` → `issue({ accountType, accountId, channel: 'email'|'sms', destination, purpose }) -> { sentTo: string (masked, e.g. "a***@gmail.com"), devOtp?: string }` and `consume({ destination, purpose, code }) -> void` (throws `HttpError 400` with `Code expired. Request a new one.` / `Incorrect code` / `Too many wrong attempts. Request a new code.`); throws `HttpError 503 'Verification is temporarily unavailable. Please try again later.'` when the chosen channel has no working sender in production; `HttpError 429` past 5/hour.
  - `checkPasswordPolicy(password, { phone, email }) -> string|null` (error message or null); `hashPassword` (cost 12) re-exported.
  - `createLockout({ repo, bus })` → `assertNotLocked(table, row)`, `recordFailure(table, row)`, `recordSuccess(table, row)`.
  - `createSessions({ repo, config })` → `start({ accountType, accountId, device, ip }) -> { token, sessionId }` (JWT claims `{ role, sid }`, `sub`, `exp` from lifetimes); `verify(token) -> { role, id, sid }` (401 if no `sid`, revoked or expired); `touch(sid)`; `list(accountType, accountId) -> [{ id, device, ip, createdAt, lastSeenAt, current }]`; `revoke(accountType, accountId, sid)`; `revokeAll(accountType, accountId, { except })`.
  - `createTotp({ repo, config })` → `beginSetup(accountType, account) -> { secret, otpauthUrl, qrPng (data URL) }`; `confirmSetup(accountType, accountId, code) -> { backupCodes: string[10] }`; `disable(accountType, accountId)`; `verifyCode(accountType, account, code) -> boolean` (TOTP or unused backup code, which is then removed); `createChallenge({accountType, accountId, device, ip}) -> challengeId`; `completeChallenge(challengeId, code) -> { accountType, accountId, device, ip }` (throws 401 when expired/used/5 wrong).
  - Events emitted: `auth.code_sent`, `auth.login_failed`, `auth.locked`, `auth.2fa_enabled`, `auth.2fa_disabled`, `auth.session_revoked`.

- [ ] **Step 1: Write failing tests** (service level, PGlite): `codes: expire, single-use, five wrong tries, newer cancels older`; `codes: never returns devOtp in production` (NODE_ENV=production, EXPOSE_DEV_OTP=true); `codes: 503 when no sender in production`; `codes: sixth code within an hour is refused`; `password policy` (`'abc12345'` ok, `'password1'` common → message, `'short1'` → length message, `'0241234567a'` for phone `+233241234567` → contains-phone message); `lockout after five failures, reset by success`; `sessions: revoked and sid-less tokens rejected`; `totp: setup, verify with otpauth-generated code, backup code works once, challenge single use and dies after five wrong codes`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Mask email as first char + `***@` + domain; phone as `+233 *** *** 567`. TOTP via `otpauth` (`new OTPAuth.TOTP({ issuer: 'MedFinder Ghana', label, secret, period: 30, digits: 6 })`, `validate({ token, window: 1 })`); secret stored with Task 1 `encrypt` as base64 JSON. Backup codes: 10 × 8 chars from `randomToken`, shown once, stored bcrypt-hashed.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `identity: codes, password policy, lockout, sessions, TOTP 2FA`.

### Task 5: Identity routes for patients, pharmacies and admins

**Files:**
- Create: `backend/src/modules/identity/{patient-auth.routes.js,pharmacy-auth.routes.js,admin-auth.routes.js,security.routes.js}`
- Modify: `backend/src/routes/patient.js`, `pharmacy.js`, `admin.js` (remove old auth handlers; mount the new routers), `backend/src/app.js` (composition root builds services and passes them), `backend/test/flow.test.js` (existing tests use the new bodies)
- Test: `backend/test/auth-flow.test.js`

**Interfaces:**
- Consumes: Task 4 services.
- Produces endpoints (all bodies JSON; every login success returns `{ token, <role>: profile }`; every 2FA account returns `{ needs2fa: true, challenge }` instead):
  - Patient: `POST /api/patient/auth/register {firstName,lastName,phone,email,password,age?,acceptTerms:true}` → `201 { needsVerification:true, email, sentTo, devOtp? }`; `POST /auth/verify-email {email, code}` → session; `POST /auth/resend-code {email, purpose:'verify'|'reset'}`; `POST /auth/login {login (phone or email), password}`; `POST /auth/forgot-password {login}` (same response always); `POST /auth/reset-password {login, code, password}`; `POST /auth/2fa {challenge, code}`.
  - Pharmacy: same set under `/api/pharmacy/auth` with `email` as login; register → `201 { needsVerification:true, email, sentTo, devOtp? }` and the pharmacy is created `pending`; admins notified only after email is verified.
  - Admin: `POST /api/admin/auth/login {email,password}`, `POST /auth/2fa`.
  - Security (mounted for each role at `/api/<role>/security`, signed in): `GET /` → `{ twoFactor: boolean, emailVerified, sessions: [...] }`; `POST /2fa/setup` → `{ secret, otpauthUrl, qrPng }`; `POST /2fa/confirm {code}` → `{ backupCodes }` and revokes other sessions; `POST /2fa/disable {password, code}`; `DELETE /sessions/:id`; `POST /sessions/revoke-all` (keeps current); `POST /password {current, password}` (policy; revokes other sessions).
  - Patient profile adds `emailVerified`, `emailMissing`, `phoneVerified`, `passwordWeak`.
  - `/api/health` adds `codes: 'email'|'sms'|'console'|'unavailable'`.

- [ ] **Step 1: Write failing tests**: `patient signs up with email code and terms`; `sign-up without acceptTerms is refused (400)`; `login by phone or by email, any case/spaces`; `existing verified patient without email logs in; profile has emailMissing true`; `old token without session id gets 401 Session expired`; `locked account answers like a wrong password and emails the owner` (fake email sender records the message); `2FA login with app code, then with backup code; reused backup code fails`; `sign out everywhere invalidates other tokens`; `pharmacy must verify email before admins are notified; forgot/reset password works`; `admin 2FA login`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** routes as thin handlers calling services; IP rate limits kept from the old handlers. On every successful password login set `password_weak = checkPasswordPolicy(...) !== null`. Update `flow.test.js` helper calls to the new bodies (`email`, `acceptTerms`, `verify-email`).
- [ ] **Step 4: Run** full suite → PASS.
- [ ] **Step 5: Commit** `identity: patient, pharmacy and admin auth routes; account security endpoints`.

### Task 6: Audit module

**Files:**
- Create: `backend/src/modules/audit/{audit.repository.js,audit.subscribers.js,audit.routes.js}`
- Modify: `backend/src/routes/admin.js` (existing `audit()` helper writes `actor_type='admin'`; old `/audit` handler replaced), `backend/src/app.js` (register subscribers)
- Test: `backend/test/audit.test.js`

**Interfaces:**
- Consumes: Task 1 `bus`; events from Tasks 4, 5, 7, 8.
- Produces: `registerAuditSubscribers(bus, repo)`; `GET /api/admin/audit?actorType=&action=&from=&to=&limit=` → `{ entries: [{ id, actorType, actorId, actorName, action, target, details, ip, createdAt }] }`; `POST /api/admin/users/:type/:id/reset-2fa` (logged `admin.reset_2fa`).

- [ ] **Step 1: Write failing tests** `failed login and 2FA enable appear in the audit log without secrets` (details JSON contains no code/password fields); `admin filters by action and date`; `admin resets a pharmacy's 2FA and it is logged`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `audit: event-driven security log with admin filters and 2FA reset`.

### Task 7: Private files module

**Files:**
- Create: `backend/src/modules/files/{files.repository.js,files.service.js,files.routes.js,policies.js}`
- Modify: `backend/src/app.js` (mount `/api/files`)
- Test: `backend/test/files.test.js`

**Interfaces:**
- Consumes: Task 1 crypto, Task 4 sessions (via `requireAuth`), `bus`.
- Produces:
  - `createFileService({ repo, bus, policies })` → `store({ kind, ownerType, ownerId, file: { buffer, mimetype, size } }) -> { id }` (rejects without data key: `HttpError 503 'Private file storage is not set up.'`; wrong type/oversize: `HttpError 400`); `open({ id, user }) -> { mime, buffer }` (policy check, `HttpError 404` if missing or denied, emits `file.viewed`); `remove(id)`; `removeAllFor(ownerType, ownerId)`.
  - `policies.register(kind, (user, fileRow) => Promise<boolean>)`; default: owner or admin. Phases 2–3 register `prescription` and `insurance_card` with pharmacy-via-order rules.
  - `privateUpload` multer middleware (memory, 8 MB, single field `file`).
  - `GET /api/files/:id` (any signed-in role) streams with `Content-Type`, `Cache-Control: no-store`, `Content-Disposition: inline`.

- [ ] **Step 1: Write failing tests** `stored file is encrypted at rest` (raw `ciphertext` doesn't contain the JPEG magic bytes); `photo EXIF is stripped` (upload a JPEG made with sharp `.withMetadata({ exif: { IFD0: { Make: 'TestCam' } } })`; reopened buffer metadata has no `exif`); `owner and admin can open, another patient gets 404`; `PDF accepted, a .exe renamed to .pdf refused`; `refuses to store without DATA_ENCRYPTION_KEY`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (type from magic bytes: `FFD8FF` JPEG, `89504E47` PNG, `%PDF` PDF, `ftypheic|ftypheix|ftypmif1` HEIC; images → `sharp(buf).rotate().jpeg({ quality: 85 })`). **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `files: encrypted private file storage with access policies`.

### Task 8: Privacy module

**Files:**
- Create: `backend/src/modules/privacy/{privacy.service.js,privacy.routes.js,retention.js}`, `backend/src/modules/privacy/policy-version.js` (exports `POLICY_VERSION = '2026-12-24'`)
- Modify: `backend/src/routes/patient.js` (`DELETE /me` delegates to privacy service), `backend/src/routes/public.js` (`/config` adds `aiTestMode`, `policyVersion`, `privacyUrl`, `termsUrl`), `backend/src/server.js` (start retention every 6 hours)
- Test: `backend/test/privacy.test.js`

**Interfaces:**
- Produces: `GET /api/patient/privacy/export` → JSON attachment `{ exportedAt, profile, addresses, orders, favorites, restockAlerts, recentSearches, sessions }`; `POST /api/{patient|pharmacy}/privacy/accept {version}`; profile responses include `consentNeeded: boolean` (stored version ≠ `POLICY_VERSION`); deletion removes private files, sessions, codes, addresses, favourites, alerts, searches and anonymises as today; `runRetention(db)` deletes per Global Constraints; `aiTestMode = !config.aiNoTraining && provider is set`.

- [ ] **Step 1: Write failing tests** `export contains the patient's own data only`; `deleting an account removes private files, sessions and personal fields`; `retention removes old codes and sessions, keeps recent audit`; `config reports aiTestMode until AI_NO_TRAINING is set`; `consentNeeded after the policy version changes`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `privacy: data export, consent tracking, full deletion, retention`.

### Task 9: Patient app

**Files:**
- Modify: `mobile/app/(auth)/register.tsx` (email required, terms checkbox linking to privacy/terms URLs from `/config`), `verify.tsx` (email code, "sent to a***@gmail.com", resend), `login.tsx` (single "Phone or email" field; handles `needs2fa`), `forgot.tsx` (login field), `mobile/app/settings.tsx` (Security and Privacy sections), `mobile/app/(tabs)/profile.tsx` (banner when `emailMissing` or `consentNeeded`), `mobile/app/assistant.tsx` (test-mode notice when `aiTestMode`), `mobile/lib/api.ts` (401 → sign out once)
- Create: `mobile/app/(auth)/two-factor.tsx`, `mobile/app/security.tsx` (password change, 2FA setup with QR image + secret + "Open in authenticator app" link, backup codes shown once with copy, devices list, sign out everywhere), `mobile/app/privacy.tsx` (policy/terms links, download my data via `Linking`/share, delete account)
- Test: `cd mobile && npx tsc --noEmit`; web export; Playwright run against a local API

- [ ] **Step 1:** Implement screens using existing `components/ui` and `components/Text`.
- [ ] **Step 2: Verify** `npx tsc --noEmit` passes and a Playwright script signs up (dev code), turns on 2FA using `otpauth` in the script to generate the code, logs out, logs in with the 2FA code, opens Security → devices. Screenshots light/dark.
- [ ] **Step 3: Commit** `patient app: email codes, terms consent, 2FA, devices, privacy screen`.

### Task 10: Pharmacy portal and admin system

**Files:**
- Modify: `pharmacy-web/src/pages/Auth.tsx` (verify-email step after registration; forgot/reset; 2FA step), `pharmacy-web/src/pages/Profile.tsx` (Security card: 2FA, devices, password), `pharmacy-web/src/api.ts` (401 handling), `admin-web/src/pages/Login.tsx` (2FA step), `admin-web/src/pages/Settings.tsx` (2FA setup, devices, reminder), `admin-web/src/Layout.tsx` (reminder banner until 2FA on), admin audit page with filters (new `admin-web/src/pages/Audit.tsx`), Pharmacies/Patients pages get "Reset 2FA"
- Create: shared `web-shared/src/security.tsx` (`TwoFactorSetup`, `SessionsList`, `TwoFactorPrompt` components used by both web apps)
- Test: `npm run build -w pharmacy-web && npm run build -w admin-web`; Playwright: pharmacy registers → verifies email (dev code) → admin sees request; admin turns on 2FA and logs in with it

- [ ] **Step 1:** Implement.
- [ ] **Step 2: Verify** builds pass and the Playwright flow above succeeds; screenshots.
- [ ] **Step 3: Commit** `pharmacy portal and admin: email verification, 2FA, devices, audit filters`.

### Task 11: Policy pages, architecture and deployment docs

**Files:**
- Create: `site/privacy.html`, `site/terms.html` (plain-language content per spec §8, processors list, contact, Act 843 rights; version `2026-12-24`), `docs/ARCHITECTURE.md` (structure, layers, patterns with file examples, security principles, migration status table)
- Modify: `docs/DEPLOYMENT.md` (Brevo setup steps; `EMAIL_PROVIDER`, `BREVO_API_KEY`, `EMAIL_FROM`, `DATA_ENCRYPTION_KEY` (with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`), `AI_NO_TRAINING`; rollout order), `README.md` (security & privacy section), `render.yaml` (new keys, `sync: false`), new `.github/workflows/backend-ci.yml` (on push/PR touching `backend/**`: `npm ci`, `npm test -w backend`, `npm audit --omit=dev --audit-level=high -w backend`)
- Test: `npm test -w backend` (full), all builds, `cd mobile && npx tsc --noEmit`

- [ ] **Step 1:** Write the pages and docs.
- [ ] **Step 2: Verify** full test suite, all builds and type checks pass.
- [ ] **Step 3: Commit** `docs: privacy policy, terms, architecture, deployment for phase 1`.

### Task 12: Rollout

- [ ] **Step 1:** Push the branch; open the PR when the owner asks.
- [ ] **Step 2:** Owner adds `EMAIL_PROVIDER=brevo`, `BREVO_API_KEY`, `EMAIL_FROM`, `DATA_ENCRYPTION_KEY` in Render; then set `EXPOSE_DEV_OTP=false`.
- [ ] **Step 3: Verify live:** `/api/health` shows `"codes":"email"`; register a temporary patient with a real inbox the owner controls (or the owner does it), confirm the email arrives and no `devOtp` is returned; delete the temporary account.
