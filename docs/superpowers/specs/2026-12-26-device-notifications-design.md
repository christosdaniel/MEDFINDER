# Notifications on the device: design

## Why

Today every notification only lives inside the apps. The apps check for new ones every 30
seconds, and only while they are open. A pharmacy with the portal closed or in the background
misses new orders, and a patient doesn't know their order is ready until they open the app.
Missed orders are lost sales and slow care. This is the first of three interface pieces. The
installable pharmacy app comes next, then the patient app's OS look.

## Goals

- Patients get a notification on their phone (Android app now, iPhone app once it exists) and
  in their browser (the patient web app) for everything that already creates an in-app
  notification.
- Pharmacies get a system notification on Windows, macOS, Android or iPhone through their
  browser. On desktop that means Chrome, Edge, Firefox or Safari. It arrives even when the
  portal tab is closed, as long as the browser is running. New orders also play a sound while
  the portal is open.
- Admins get browser notifications for their existing events: a new pharmacy request, and a
  pharmacy that changed its details.
- Tapping a notification opens the right screen: the order, the insurance card, the medicine
  or the stock list.
- Each person can turn notifications off for the device they're on.

## Non-goals

- New kinds of notification, or marketing messages to patients. Only what `notify()` already
  sends.
- SMS and changes to email.
- Building or publishing the iPhone app. The code supports iPhones, but iPhone notifications
  start only once there is an Apple Developer account and an iOS build.
- The "Install MedFinder" button for pharmacies. That's the next piece, though the service
  worker built here is part of it.
- Quiet hours, or a per-category settings page.

## Anti-goals (a failure even if it "works")

- A push that fails, is slow, or isn't configured must never fail or delay the action that
  caused it (placing an order, accepting it, approving a card).
- No health details on a lock screen. The pushed text for prescription decisions and insurance
  results is generic. The full text stays in the app.
- No Firebase Analytics or any other tracking SDK. Firebase is used only to deliver messages.

## Approaches considered

1. **Firebase for phones, plus the browsers' own Web Push for the web (chosen).** One Firebase
   project delivers to Android now and to iPhones later, once an Apple key is uploaded to it.
   Browsers use standard Web Push with keys our server makes. One outside company. A bit more
   server code, because there are two senders.
2. **Expo's push service in front of Firebase.** One API for both phone types, but it adds an
   Expo account and a third company that sees every message. It also does nothing for the web,
   so Web Push would still be needed. Rejected: more accounts and more parties holding
   patients' order updates.

## How it works

### Devices

- A new table `push_devices` stores:
  - `account_type` (patient, pharmacy or admin) and `account_id`;
  - `kind` (`fcm` or `web`);
  - the token (FCM) or the subscription (Web Push endpoint and keys);
  - the platform label (android, ios, web), created and last-seen times, and the session it
    was registered from.
- Tokens are unique: registering the same token again moves it to the new account. This is
  for a shared phone where someone else signs in.
- A device is removed:
  - when the person turns notifications off on it;
  - when that session signs out;
  - when Firebase or the browser's push service says the token is gone (FCM `UNREGISTERED`, Web
    Push 404 or 410);
  - when the account is deleted or the admin is removed.
- API, for each of patient, pharmacy and admin, signed in:
  - `POST /api/<role>/push/devices` registers this device;
  - `DELETE /api/<role>/push/devices` with the token or endpoint turns it off;
  - `GET /api/push/web-key` (public) gives the browser's public key.
- The existing unused `patients.push_token` column is left alone. Builder may drop it from use.

### Sending

- `notify()` keeps storing the in-app row exactly as now. After that it hands the message to a
  new `modules/push` without waiting for it. Errors are logged and never thrown back.
- `modules/push` sends to every device of that recipient. Senders are a Strategy, like
  payments:
  - **FCM HTTP v1**, using a Google service account from `FIREBASE_SERVICE_ACCOUNT`;
  - **Web Push** with VAPID keys;
  - **a recording stand-in** for tests and local runs.
- If `FIREBASE_SERVICE_ACCOUNT` isn't set, phone pushes are skipped quietly. Web Push still
  works.
- **VAPID keys:** the server makes a key pair the first time it needs one and stores it in
  settings, with the private key encrypted using the existing `DATA_ENCRYPTION_KEY`. The owner
  sets nothing up for browsers.
- **Message:** title and body from `notify()`, plus `data` (type, orderId, etc.) for opening
  the right screen.
- **Generic text on the lock screen** for these types:
  - `prescription_checked` and `prescription_rejected`: title "Update on order MF-…" (the
    order code), body "Open MedFinder to see the pharmacist's note."
  - `insurance`: title "Insurance card update", body "Open MedFinder to see the result."
- Restock alerts keep the medicine name, because that's what the patient asked to be told. The
  builder may make it generic for prescription-only medicines (builder's call, noted).
- **Android channels:** "Orders" (high importance, sound) for order, refund, new_order,
  order_cancelled and low_stock, and "Updates" (default) for the rest.

### Patient app (Android and iPhone)

- Uses `expo-notifications`.
- Permission is asked at a moment that makes sense:
  - right after the patient's first order is placed, with the screen copy "Get a notification
    when your order is accepted and ready?" and the buttons Turn on / Not now;
  - or from Profile → Settings → Notifications (an on/off switch for this phone).
- "Not now" isn't asked again for 30 days.
- Android needs `google-services.json` from the Firebase project. CI copies it into the build
  from a GitHub secret (`GOOGLE_SERVICES_JSON`). The APK builds without it, just with no phone
  pushes.
- A tap on a notification opens the screen for its type:
  - order and refund types → `/order/[id]`;
  - insurance → `/insurance`;
  - restock → `/medicine/[id]`;
  - anything else → Notifications.
- Signing out unregisters this phone first.

### Web (patient web app, pharmacy portal, admin console)

- A small service worker in each web app receives pushes and shows the notification. A click
  focuses an open tab or opens the right page.
- **Pharmacy portal:** the dashboard shows a banner until notifications are on or dismissed:
  "Turn on notifications so you don't miss new orders" [Turn on] [Not now]. There's also an
  on/off switch in Pharmacy profile.
- While the portal is open, a new order also plays a short sound and shows the in-page toast
  (from the existing 30-second check).
- **Admin console:** the same switch in Settings.
- **Patient web app:** the same Settings switch as the phone app.
- **iPhone and iPad browsers:** Web Push only works after the site is added to the Home Screen
  (iOS 16.4 or later). The switch says so there, instead of failing silently.
- When the browser has blocked notifications, the switch explains how to allow them in the
  browser's settings.
- **"Add MedFinder to your Home Screen" prompt (patient web app, added at the owner's request).**
  - Shown to iPhone and iPad visitors in Safari who haven't added the site yet.
  - It shows the two steps: tap Share, then "Add to Home Screen".
  - Dismissible. After "Not now" it isn't shown again for 30 days.
  - It's never shown once the app is already opened from the Home Screen (standalone display
    mode).
  - The web app gets a manifest (name, icons, theme colour), so the Home Screen icon and
    full-screen launch look right.
  - Until there is an Apple Developer account, this is how iPhone users get MedFinder and its
    notifications.

### Privacy and docs

- **Privacy policy:**
  - Google Firebase delivers phone notifications;
  - the person's browser maker delivers web notifications (Google, Apple, Mozilla or Microsoft);
  - notifications on the lock screen never show prescription or insurance details;
  - device tokens are deleted on sign-out, on turning notifications off, and on account
    deletion.
  - The policy version changes.
- **Data download:** includes the list of this person's registered devices (platform and date
  only, no tokens).
- **Security log:** `push.device_added` and `push.device_removed`.
- **Docs:** ARCHITECTURE gets a row for `modules/push`, and README covers notifications.

## Owner steps (after merge)

1. Create a free Firebase project ("MedFinder", Google Analytics off) and add an Android app with
   the package `gh.medfinder.app`.
2. Download `google-services.json` and save it as the GitHub secret `GOOGLE_SERVICES_JSON`.
3. In Firebase, go to Project settings → Service accounts and generate a key. Add the whole JSON
   as `FIREBASE_SERVICE_ACCOUNT` on Render.
4. Publishing on the Play Store is a separate, later step through Google Play Console (a one-off
   $25 fee, then a closed test with 12 testers for 14 days for a new personal account). Firebase
   doesn't publish anything.
5. Later, for iPhones: an Apple Developer account, an APNs key uploaded to Firebase, and an iOS
   build.

## Left to the builder

- Which libraries to use. Suggested: `web-push` for Web Push, and `google-auth-library` plus
  fetch for FCM, rather than all of `firebase-admin`.
- How long a failed send is retried. At most one retry, never blocking.
- The exact service-worker file layout per web app, and how it's served under GitHub Pages
  paths.
- The new-order sound file. Short, royalty-free, or made in code.
