# Notifications on the Device Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every in-app notification also reaches the person's phone (Firebase) or browser (Web Push), opens the right screen when tapped, and can be switched off per device. iPhone users get a prompt to add the web app to their Home Screen.

**Architecture:**
- `notify()` keeps writing the in-app row, then hands the message to a new `modules/push` without waiting.
- `modules/push` keeps a `push_devices` table and sends through pluggable senders (FCM HTTP v1, Web Push, or a recording stand-in for tests).
- The patient app registers an FCM token with `expo-notifications`. The three web apps register a Web Push subscription through a small service worker.

**Tech Stack:**
- Backend: Node 22 ESM, Express 5, pg or PGlite, node:test, `web-push`, `google-auth-library`.
- Patient app: Expo 58 with `expo-notifications`.
- Portals: Vite React with `web-shared`.
- Browser checks: Playwright.

**Spec:** `docs/superpowers/specs/2026-12-26-device-notifications-design.md`

## Global Constraints

**Sending**
- Sending never blocks or fails the action that caused it:
  - `notify()` returns once the in-app row is written;
  - push errors are logged and swallowed;
  - each send has a 10-second timeout and at most one retry.
- If `FIREBASE_SERVICE_ACCOUNT` is unset, FCM devices are skipped quietly. Web Push still sends.
- VAPID keys are generated on first need. They're stored in `settings` (`push_vapid_public`, and `push_vapid_private_enc` encrypted with `encryptText`). No env var is needed.
- With no `DATA_ENCRYPTION_KEY`, as in some local runs, the keys are kept in memory only for that process.

**Lock-screen text (exact)**
- `prescription_checked` and `prescription_rejected`: title "Update on order {code}", body "Open MedFinder to see the pharmacist's note."
- `insurance`: title "Insurance card update", body "Open MedFinder to see the result."
- `{code}` is `data.code` if given, else the first `MF-[A-Z0-9]+` in the `notify()` title. With neither, the title is "Update on your order".
- Every other type: the `notify()` title and body.
- The in-app row always keeps the full text.

**Android channels**
- `orders` ("Orders", high importance, sound) for the types `order`, `refund`, `new_order`, `order_cancelled`, `low_stock`.
- `updates` ("Updates", default) for everything else.

**Devices**
- A device row is unique by token. For FCM that's the token; for Web Push it's the endpoint.
- Registering a token that's already stored moves it to the new account and session.
- A device is removed when:
  - it's switched off;
  - its session signs out;
  - the sender reports it gone (FCM `UNREGISTERED` or `INVALID_ARGUMENT` for the token, Web Push 404 or 410);
  - the account is deleted or the admin is removed.

**Tap targets**
- Order and refund types (`order`, `refund`, `prescription_checked`, `prescription_rejected`) with `data.orderId`: patient → `/order/{orderId}`; pharmacy → `/orders/{orderId}`.
- `insurance` → `/insurance`.
- `restock` with `data.medicineId` → `/medicine/{medicineId}`.
- `new_order` and `order_cancelled` (pharmacy) → `/orders/{orderId}`; `low_stock` → `/stock`.
- `pharmacy_request` (admin) → `/pharmacies`.
- Anything else → the notifications screen (patient `/notifications`), or the root of the portal.

**Copy (exact)**
- Ask after the first order: "Get a notification when your order is accepted and ready?" with the buttons "Turn on" and "Not now". "Not now" stores the time and doesn't ask again for 30 days.
- Settings switch label:
  - phone app: "Notifications on this phone";
  - browsers: "Notifications on this browser".
- Pharmacy dashboard banner: "Turn on notifications so you don't miss new orders" with "Turn on" and "Not now".
- Blocked by the browser: "Notifications are blocked for this site. Allow them in your browser's site settings, then try again."
- iPhone or iPad in Safari, not added to the Home Screen: "On iPhone, add MedFinder to your Home Screen first (tap Share, then Add to Home Screen), then turn this on."
- Home Screen prompt: title "Add MedFinder to your Home Screen", text "Tap Share, then “Add to Home Screen”.", button "Not now" (hidden for 30 days after). Never shown in standalone display mode.

**Privacy**
- No Firebase Analytics or any other tracking SDK.
- Audit actions: `push.device_added`, `push.device_removed`.
- The data download lists devices as platform and added date only, never tokens.
- `POLICY_VERSION` becomes `'2026-12-27'`.

## Review Focus

1. **A sender that hangs or throws** must not delay `notify()`. The order route answers at normal speed and the in-app row exists. Test in Task 1.
2. **A shared phone**: when a second patient registers the same FCM token, the first patient stops getting pushes on it. Test in Task 2.
3. **Signing out on one device** removes only that session's devices. The same account's other phone keeps notifications. Test in Task 2.
4. **A gone device** (Web Push 410, or FCM `UNREGISTERED`) is deleted. A temporary error (500, timeout) keeps it. Test in Task 1.
5. **No Firebase configured**: FCM devices are skipped without errors, and web devices of the same account still get the push. Test in Task 1.

---

### Task 1: Push module and sending

**Files:**
- Create:
  - `backend/src/modules/push/push.repository.js`
  - `backend/src/modules/push/push.service.js`
  - `backend/src/modules/push/senders.js`
  - `backend/src/modules/push/vapid.js`
  - `backend/src/modules/push/index.js`
- Modify:
  - `backend/src/schema.js`: table `push_devices` (id SERIAL, account_type, account_id, kind TEXT `'fcm'|'web'`, token TEXT UNIQUE NOT NULL, p256dh, auth, platform, session_id, created_at, last_seen_at) plus an index on (account_type, account_id).
  - `backend/src/lib/notify.js`: after the INSERT, call `push.send(...)` without awaiting it, with `.catch` logging.
  - `backend/package.json`: add `web-push` and `google-auth-library`.
- Test: `backend/test/push.test.js`.

**Interfaces:**
- Produces:
  - `lockScreenText({type, title, body, data}) -> {title, body}`, pure, exported from `push.service.js`.
  - `channelFor(type) -> 'orders'|'updates'`.
  - `pushRepo`:
    - `add({accountType, accountId, kind, token, p256dh?, auth?, platform, sessionId})`, an upsert on token;
    - `list(accountType, accountId)`;
    - `removeToken(token)`;
    - `removeSession(accountType, accountId, sessionId)`;
    - `removeAll(accountType, accountId)`;
    - `listPublic(accountType, accountId) -> [{platform, addedAt}]`.
  - A sender is `{ send(device, payload) -> Promise<'ok'|'gone'|'error'> }`. The payload is `{title, body, data, channel}`, with `data` values stringified for FCM.
  - `push.send(recipientType, recipientId, {type, title, body, data}) -> Promise<{sent, removed}>`.
  - `setPushSenders({fcm, web})` and `resetPushSenders()` for tests. The default FCM sender is `null` when `FIREBASE_SERVICE_ACCOUNT` is unset.
  - `webPublicKey() -> Promise<string>`.

- [ ] **Step 1: Write the failing tests** in `push.test.js`. Use the PGlite memory setup from the existing tests.
  - `lockScreenText hides prescription and insurance details`:
    - prescription_rejected with `data.code: 'MF-1001'` gives `{title:'Update on order MF-1001', body:"Open MedFinder to see the pharmacist's note."}`;
    - prescription_checked with no data.code and the title 'Prescription approved for MF-AB12C34' gives the title 'Update on order MF-AB12C34';
    - insurance gives the exact insurance copy;
    - a `new_order` keeps its own title and body.
  - `channelFor`: new_order and refund → 'orders'; welcome and insurance → 'updates'.
  - `send goes to every device of the recipient through its sender`: one fcm and one web device; recording senders each receive one payload with the right channel and data.
  - `a gone device is removed, an error keeps it`: the web sender returns 'gone' for one device and 'error' for another; afterwards `list` has only the second.
  - `no Firebase: fcm devices skipped, web still sent`: `setPushSenders({fcm:null, web:rec})`; the result is `sent:1`; nothing throws.
  - `notify() does not wait for a hanging sender`: the web sender never resolves; `await notify('patient', id, 'order', 'T', 'B')` resolves within 500 ms, and the notifications row exists.
  - `vapid keys are made once and reused`: two `webPublicKey()` calls return the same string, and `settings` holds `push_vapid_private_enc`, which is not equal to the raw key.
  - `fcm sender builds an HTTP v1 request and maps UNREGISTERED to gone`: an injected fetch captures the URL `https://fcm.googleapis.com/v1/projects/{project_id}/messages:send`, a body with `message.token`, `message.android.notification.channel_id`, and all data values as strings. A 404 response with `UNREGISTERED` maps to 'gone'; a 500 maps to 'error'. The access token comes from an injected `getAccessToken`.
- [ ] **Step 2: Run** `node --test backend/test/push.test.js`. Expected: FAIL, because the module isn't found.
- [ ] **Step 3: Implement** the module files. In `senders.js`:
  - `createFcmSender({serviceAccount, fetch, getAccessToken})`. The default `getAccessToken` uses `google-auth-library` JWT with the scope `https://www.googleapis.com/auth/firebase.messaging`.
  - `createWebSender({getVapid})`, using `web-push`. It sends a JSON payload `{title, body, data}`, uses TTL 86400, and maps statusCode 404/410 to 'gone'.
  - The 10-second timeout and the single retry on 'error' live in `push.service.js`.
- [ ] **Step 4: Run** `node --test backend/test/push.test.js`, then `npm test -w backend`. Expected: all pass.
- [ ] **Step 5: Commit** "push: devices table and sending through Firebase and Web Push".

### Task 2: Device routes and the account lifecycle

**Files:**
- Create: `backend/src/modules/push/push.routes.js`.
- Modify:
  - `routes/patient.js`, `routes/pharmacy.js` and `routes/admin.js`: `r.use('/push', pushDeviceRoutes('<role>'))` after `requireAuth`.
  - `routes/public.js` (or `app.js`): `GET /api/push/web-key` → `{key}`.
  - `modules/identity/security.routes.js`: on logout, `pushRepo.removeSession(role, req.user.id, req.user.sid)` before revoking.
  - `modules/privacy/privacy.service.js`: export `devices: listPublic(...)` for patients and pharmacies; deleting a patient or pharmacy calls `removeAll`.
  - `routes/admin.js`: the admin-removal transaction also deletes that admin's push devices.
  - `modules/audit/audit.subscribers.js`: add `push.device_added` and `push.device_removed`.
- Test: append to `backend/test/push.test.js`.

**Interfaces:**
- Consumes: `pushRepo` from Task 1.
- Produces:
  - `POST /api/{patient|pharmacy|admin}/push/devices`, with the body either `{kind:'fcm', token, platform:'android'|'ios'}` or `{kind:'web', subscription:{endpoint, keys:{p256dh, auth}}, platform:'web'}`. Returns 201 `{ok:true}`.
  - `DELETE /api/{role}/push/devices`, with the body `{token}` or `{endpoint}`. Removes it only if it belongs to the caller. Returns `{ok:true}`.
  - `GET /api/push/web-key` returns `{key}`. It's public.
- Validation:
  - token or endpoint: 10–1000 chars, and an endpoint must start with `https://`;
  - platform in `android|ios|web`;
  - errors use the exact message "This device can't receive notifications".

- [ ] **Step 1: Write the failing tests**:
  - `a patient registers a phone and a browser, then turns the browser off`: `list` shows two devices, then one.
  - `the same token registered by a second patient moves to them`.
  - `signing out removes only that session's devices`: two logins for the same patient, each registering a device; after logout of the first, the second device remains.
  - `a pharmacy can't remove a patient's device`: DELETE with the patient's token as a pharmacy leaves it in place.
  - `the data download lists devices without tokens`: the export contains `devices:[{platform:'android', addedAt}]`, and its JSON doesn't contain the token string.
  - `deleting the account removes its devices`.
  - `removing an admin removes their devices`.
  - `web-key is public and stable`.
  - `bad subscription is refused`: an endpoint `http://x` gives 400 with the exact message.
- [ ] **Step 2: Run** `node --test backend/test/push.test.js`. Expected: the new tests fail with a 404 on the routes.
- [ ] **Step 3: Implement** the routes and the hooks, and emit the audit events (target `{role}:{id}`, details `{platform}`).
- [ ] **Step 4: Run** `npm test -w backend`. Expected: all pass.
- [ ] **Step 5: Commit** "push: device routes, sign-out, data download and deletion".

### Task 3: Patient phone app (Android, ready for iPhone)

**Files:**
- Create:
  - `mobile/lib/push.ts`: `pushSupported()`, `pushStatus() -> 'on'|'off'|'blocked'|'unsupported'|'needs-home-screen'`, `turnOnPush() -> Promise<status>`, `turnOffPush()`, `maybeAskAfterOrder(show)`, and `routeForNotification(data) -> string`.
  - `mobile/app.config.js`: spreads `app.json` and sets `android.googleServicesFile` only when `./google-services.json` exists.
- Modify:
  - `mobile/package.json`: `expo-notifications ~58`.
  - `mobile/app.json` plugins: `expo-notifications` with color `#0b4a2e`.
  - `mobile/.gitignore`: `google-services.json`.
  - `.github/workflows/android-apk.yml`: before prebuild, write `secrets.GOOGLE_SERVICES_JSON` to `mobile/google-services.json` when it's set.
  - `mobile/app/_layout.tsx`: a notification-tap listener → `router.push(routeForNotification(data))`; create the Android channels `orders` and `updates` at start.
  - `mobile/app/settings.tsx`: a "Notifications" group with the switch.
  - `mobile/app/checkout.tsx`: after a successful first order, call `maybeAskAfterOrder`.
  - `mobile/lib/session.tsx`: `signOut` calls `turnOffPush()` first, best effort.
- On native:
  - `turnOnPush` asks permission and gets `getDevicePushTokenAsync()` (an FCM token on Android, an APNs token on iOS, which is sent as `kind:'fcm'` only on Android);
  - on iOS it returns 'unsupported' until FCM on iOS is set up (spec: iPhone app later);
  - it posts to `/patient/push/devices` and stores the token in storage key `mf_push_token`.
- On web, the push helpers delegate to Task 5's web helper. Until Task 5, `pushStatus()` returns 'unsupported' on web.

- [ ] **Step 1:** Unit-test the pure helper `routeForNotification`. It lives in the dependency-free `mobile/lib/push-routes.ts`, and the test is `mobile/lib/push-routes.test.ts`, run with `node --experimental-strip-types --test mobile/lib/push-routes.test.ts` (Node 22). Cases: order + orderId 7 → `/order/7`; insurance → `/insurance`; restock + medicineId 3 → `/medicine/3`; unknown → `/notifications`. Run it. Expected: FAIL, because it doesn't exist yet.
- [ ] **Step 2:** Implement `lib/push-routes.ts` and `lib/push.ts`, which re-exports `routeForNotification`. Then do the app.config, plugin, CI and screen edits. Exclude `*.test.ts` from the mobile tsconfig if Metro or tsc pick it up.
- [ ] **Step 3: Run** `node --experimental-strip-types --test mobile/lib/push-routes.test.ts` and `cd mobile && npx tsc --noEmit`. Expected: pass, and tsc clean.
- [ ] **Step 4: Run** `cd mobile && npx expo prebuild --platform android --no-install --clean` in the scratchpad copy, with and without a dummy `google-services.json`. Expected: both succeed. With the file, `android/app/google-services.json` exists. Delete the generated `android/` afterwards.
- [ ] **Step 5: Commit** "mobile: phone notifications with Firebase".

### Task 4: Pharmacy portal and admin console browser notifications

**Files:**
- Create:
  - `web-shared/src/push.ts`: `webPushStatus()`, `turnOnWebPush(api, base)`, `turnOffWebPush(api, base)` and `PushSwitch({api, base})`. It handles the blocked and iPhone-not-on-Home-Screen texts.
  - `pharmacy-web/public/sw.js` and `admin-web/public/sw.js`, the same file: `push` → `showNotification(title, {body, data, icon, tag})`; `notificationclick` → focus an open client or `openWindow(scope + route)`. Routes come from the Global Constraints.
  - `pharmacy-web/public/new-order.mp3`, or a sound made with WebAudio in code (builder's call).
- Modify:
  - `web-shared/src/index.ts`: export the push helpers.
  - `pharmacy-web/src/pages/Dashboard.tsx`: the banner, with "Not now" stored in localStorage `mf_push_banner_off`.
  - `pharmacy-web/src/pages/Profile.tsx` (the pharmacy profile page): `PushSwitch`.
  - `pharmacy-web/src/Layout.tsx`: when the pending count rises between checks, play the sound and show a toast "New order".
  - `admin-web/src/pages/Settings.tsx`: `PushSwitch`.
- The service worker is registered at `import.meta.env.BASE_URL + 'sw.js'` with scope `BASE_URL`.
- `turnOnWebPush` fetches `/push/web-key`, subscribes with `applicationServerKey`, and posts to `{base}/push/devices`. `base` is `/pharmacy` or `/admin`.

- [ ] **Step 1:** Write `$SP/push4.cjs` (Playwright, Chromium, `grantPermissions(['notifications'])`). It:
  - signs in to the pharmacy portal and expects the banner text;
  - clicks "Turn on" and expects the API's device list for that pharmacy to have one web device (checked through a test-only DB query script or the data download);
  - places a patient order through the API and expects the service worker to have shown a notification. It checks this by evaluating `registration.getNotifications()` in the page, which needs a real push subscription. If headless Chromium can't subscribe, the check falls back to calling the sw's push handler with a synthetic event, and that's ledgered;
  - expects the pending-count toast "New order";
  - signs in to the admin console and checks the switch shows "Notifications on this browser".
  Run it. Expected: FAIL, because there's no banner.
- [ ] **Step 2: Implement** the files above.
- [ ] **Step 3: Run** `npm run typecheck`, both builds, and `node $SP/push4.cjs`. Expected: all pass.
- [ ] **Step 4: Commit** "portals: browser notifications and new-order sound".

### Task 5: Patient web app: browser notifications and the Home Screen prompt

**Files:**
- Create:
  - `mobile/public/sw.js`: the same handler as Task 4, with the patient routes.
  - `mobile/public/manifest.webmanifest`: name "MedFinder", short_name "MedFinder", display "standalone", theme_color "#0b4a2e", background "#ffffff", icons from the existing assets (192 and 512).
  - `mobile/components/HomeScreenPrompt.tsx`.
- Modify:
  - `mobile/lib/push.ts` (web branch): uses the same steps as `web-shared/src/push.ts`, copied into the app as `mobile/lib/web-push.ts`, since mobile isn't a workspace. Base `/patient`.
  - `mobile/app/+html.tsx`, created if missing: the manifest link, `apple-mobile-web-app-capable`, the theme colour, and `apple-touch-icon`.
  - `mobile/app/(tabs)/index.tsx`: shows `HomeScreenPrompt` on iOS Safari only, when it isn't standalone and isn't dismissed within 30 days (storage key `mf_a2hs_off`).

- [ ] **Step 1:** Write `$SP/push5.cjs`. It:
  - uses an iPhone 14 device profile (Safari user agent, not standalone) and expects the prompt's exact title, then "Not now" hides it and a reload keeps it hidden;
  - in Chromium desktop with notifications granted, opens Settings, flips "Notifications on this browser" on, and expects one web device for the patient;
  - flips it off and expects zero.
  Run it. Expected: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run** `cd mobile && npx tsc --noEmit`, restart Expo web with `--clear`, and run `node $SP/push5.cjs` in light and dark. Expected: pass. Check the screenshots.
- [ ] **Step 4: Commit** "patient web: browser notifications and Add to Home Screen prompt".

### Task 6: Privacy policy and docs

**Files:**
- Modify:
  - `site/privacy.html`: a "Notifications" section using the spec's Privacy bullets; the providers table gets Google Firebase (phone notifications) and the browser push services; update the version line.
  - `backend/src/modules/privacy/policy-version.js`: `'2026-12-27'`.
  - `docs/ARCHITECTURE.md`: a `modules/push` row.
  - `README.md`: notifications for patients, pharmacies and admins, plus the owner steps from the spec.
  - `backend/.env.example`, if present: `FIREBASE_SERVICE_ACCOUNT=` with a comment.

- [ ] **Step 1:** Make the edits.
- [ ] **Step 2: Run** `npm test -w backend`. Expected: all pass.
- [ ] **Step 3: Commit** "docs: notifications on the device".

## Owner steps after merge

1. Firebase project "MedFinder" with Analytics off; add the Android app `gh.medfinder.app`.
2. Save `google-services.json` as the GitHub secret `GOOGLE_SERVICES_JSON`.
3. Save the Firebase service account JSON as `FIREBASE_SERVICE_ACCOUNT` on Render.
4. Later: the Apple Developer account, then an APNs key in Firebase and an iOS build.
