<p align="center"><img src="assets/medfinder-logo.png" alt="MedFinder – Find medicine, save time and stay healthy." width="520"></p>

# MedFinder Ghana

MedFinder helps patients find medicine fast. Patients search for a medicine, see which nearby pharmacies have it in stock and at what price, then order it for pickup or delivery. Pharmacies keep their stock up to date from the Excel or Access files they already use. An admin team verifies pharmacies and controls both apps.

| System | Folder | Who uses it | Tech |
|---|---|---|---|
| **Patient mobile app** | [`mobile/`](mobile) | Patients / customers | Expo (React Native) + Expo Router, iOS & Android |
| **Pharmacy web app** | [`pharmacy-web/`](pharmacy-web) | Pharmacies | React + Vite |
| **Admin console** | [`admin-web/`](admin-web) | MedFinder staff | React + Vite |
| **API + database** | [`backend/`](backend) | All three apps | Node.js, Express, PostgreSQL (Supabase) |
| **Stock Sync agent** | [`tools/stock-sync-agent/`](tools/stock-sync-agent) | Pharmacy's own computer | Node.js script, no dependencies |

Design references: [use case diagram](docs/diagrams/use_case_diagram.drawio), [activity diagram](docs/diagrams/activity_diagram.drawio), and the Figma Make prototype. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the parts fit together.

---

## Features

### Patient app (mobile)
- **Sign up with phone + OTP**, log in with phone and password. The app **remembers you**: the session is stored securely on the phone (Keychain / Keystore), so you go straight to Home next time. Your last phone number is pre-filled.
- **Home**: medicines and prices at pharmacies near you, nearby pharmacies (sorted by distance using GPS), popular medicines with "from" prices, other pharmacies, and admin announcements.
- **Search** medicines (or pharmacies by name/area), with recent and popular searches.
- **Compare** every pharmacy that stocks a medicine: price, stock level (Available / Low / Out), distance, delivery fee, and a map. Sort by nearest or cheapest.
- **Pharmacy page**: profile picture, bio, address, opening hours, phone/WhatsApp, map, directions, and the full list of medicines with photos, prices and stock (tap a photo to enlarge).
- **Profile picture**: take a photo or pick one from the gallery.
- **Order** from one pharmacy: pickup or delivery, notes. **Order for someone else**: their name and phone go to the pharmacy, which calls them. Deliveries beyond a pharmacy's delivery radius are refused.
- **Choose a location** like a ride or food app: drag the map under a pin, search for a place (Google), use your current location, or pick a saved address or a recent place. Used for the Home header, checkout and saved addresses. **Directions** open in Google Maps, Apple Maps (iPhone) or Waze.
  - Google keys: `GOOGLE_MAPS_SERVER_KEY` (Render; Places API (New) + Geocoding), `GOOGLE_MAPS_WEB_KEY` (Render; Maps JavaScript API, limited to the website), `GOOGLE_MAPS_ANDROID_KEY` (GitHub secret for the APK build; Maps SDK for Android). Without them the app still works: search falls back to typing the address, and the map is hidden.
- **Pay in the app** with Mobile Money or card through Paystack (the money goes straight to the pharmacy), or cash at pickup / on delivery when the pharmacy's rider collects cash. The order reaches the pharmacy only once it's paid; refunds are automatic if it doesn't go ahead; a receipt is emailed. Turn it on in the admin console (*App control → Payments in the app*) after setting `PAYSTACK_SECRET_KEY` on Render.
- **Order with a prescription**: take a photo or upload a picture or PDF, list the medicines, and see which pharmacies have everything (price, distance, delivery). Attaching a prescription is optional; the pharmacist records a decision (checked, approved without, or declined with a reason) before accepting any order with a prescription medicine. Saved under *Profile → My prescriptions*; stored encrypted.
- **Health insurance**: add your card under *Profile → Health insurance* (insurer, member number, expiry, photo). MedFinder staff check it; once verified you see pharmacies' **insured prices**. Pharmacies never see the card. Optional.
- **Sales and insured prices**: discounted items show the new price, the old price struck through, and a *Sale* or *Insured price* tag. Checkout always charges the price worked out on the server today.
- **Track orders** live: placed → accepted → preparing → ready / on the way → completed. Cancel while still pending.
- **Restock alerts**: "Notify me when available" when no pharmacy has a medicine.
- **Notifications** in the app, and on the phone (Android, through Firebase) or browser (Web Push) once turned on: after the first order, or in *Profile → Appearance & preferences*. Tapping one opens the order, insurance card or medicine. On iPhone, add the website to the Home Screen first; the app shows how.
- **Report a pharmacy**, edit profile and address, change password, delete account.
- **Appearance & preferences**: light, dark or system theme; normal, large or extra-large text; default sort (nearest or cheapest) and default pickup or delivery. Saved on the account.
- **Health assistant (AI)**: chat about a medicine, a symptom or an illness in plain language. It checks MedFinder's live stock and suggests pharmacies near you with the price, with safety rules built in (emergencies → call 112, prescription-only medicines, malaria testing). Works with Claude, or Google Gemini's free tier for testing; switch it on or off in the admin console (*Features → Health assistant*).
- **Saved addresses**: home, work and others, with a default to pick at checkout.
- **Android APK**: download from the [android-latest release](https://github.com/christosdaniel/MEDFINDER/releases/tag/android-latest). Each build is numbered (version 1.0.N). When a newer one is published the app offers it (*Download* / *Later*), and versions below the admin's *Minimum app version* must update before they can be used.

### Pharmacy web app
- **Your page in the app**: cover photo and brand colour shown to patients, with a live preview. **Appearance**: light/dark theme and text size for staff.
- **Register** the pharmacy (licence, contact, address, map pin from GPS or coordinates, bio, opening hours, delivery fee). It goes live after admin approval.
- **Dashboard**: new orders, today's sales, low stock, orders this week, and medicines patients are looking for.
- **Stock & prices**: add medicines, edit price and quantity in place, low-stock thresholds, and a **photo of each medicine** (the pack the pharmacy sells). The first photo of a medicine also becomes its default picture for patients. **Medicines without a photo get one automatically** from Wikimedia Commons (free-licence photos only, credited), and pharmacies can pick from suggested photos with one click.
- **Discounts**: in *Stock & prices → Edit*, set a percent off or a new price, for everyone (a sale) or for insured patients only, with an optional end date. Orders show "insured price, was …" or "sale, was …" on each line.
- **Profile picture** (logo or shopfront) so patients recognise the pharmacy.
- **Link your database**:
  - Upload **Excel (.xlsx), CSV, or Microsoft Access (.mdb / .accdb)**. Columns are detected automatically (e.g. "Drug Name", "Selling Price", "Qty on hand") with a preview and manual column mapping. Choose *update listed medicines* or *full stock take*.
  - **Automatic sync**: run the Stock Sync agent on the pharmacy computer. It watches the stock file and uploads it every time it is saved, using a private sync key.
- **Orders**: new, in progress and history. Each order shows the **patient's name, phone (call / WhatsApp / SMS), email, delivery address and directions**. Accept or decline, then mark preparing, ready / out for delivery, completed. Stock is reserved when an order is accepted. Orders with a prescription medicine show the attached prescription (or "no prescription attached"); record **Prescription checked**, **Approve without prescription** or **Decline prescription** before accepting.
- **Payouts**: add the Mobile Money wallet or bank account where payments in the app are sent (needs your password, and your two-step code if it is on; you are emailed on every change), and see each payment with Paystack's fee, any commission and your share. Orders paid in the app show **Paid in app**. In *Pharmacy profile* choose whether your rider collects cash on delivery.
- **Subscription** (monthly plan, free trial, billing history) and **profile** settings.
- **Notifications on this browser**: new orders, cancellations and low stock, even with the tab closed (dashboard banner or *Pharmacy profile*). While the portal is open, a new order also plays a short sound and shows a toast.

### Admin console
- **Verify pharmacies**: review licence and details, approve, reject (with reason), suspend or reinstate. Pharmacies are notified.
- Watch listings: stock per pharmacy, last stock update, stale listings, complaints.
- **Patients** (suspend / reactivate, insurance status), **orders** across the platform.
- **Insurance cards**: check each card's photos and details, approve, or say why it isn't accepted (the patient is notified). Every photo view is logged.
- **Complaints**: investigate, warn the pharmacy, resolve (patient is notified).
- **App control**: switch features on or off for the patient app and pharmacy portal (delivery, Mobile Money, restock alerts, stock import, sync agent, maintenance mode...), add new feature switches, and publish announcements. No app update needed.
- **Notifications on this browser** for pharmacies waiting for approval (*Settings*).
- Medicine catalogue clean-up and default medicine photos, system settings (subscription price, trial days, support phone, minimum app version), admin accounts and an audit log.

---

## Quick start (local)

Requires **Node.js 22.13 or newer**. Locally the API uses an embedded PostgreSQL (PGlite, data in `backend/data/pglite`), so nothing else needs installing. In production it uses Supabase.

```bash
npm install
```

```bash
npm run seed
```

```bash
npm run dev:api
```

In separate terminals:

```bash
npm run dev:pharmacy
```

```bash
npm run dev:admin
```

- API: http://localhost:4000/api
- Pharmacy web app: http://localhost:5173
- Admin console: http://localhost:5174

### Patient mobile app (on your iPhone or Android phone)

1. Install **Expo Go** from the App Store / Play Store.
2. Put the phone and your computer on the **same Wi-Fi**.
3. Keep the API running (`npm run dev:api` above), then in a new terminal:

```bash
cd mobile && npm install
```

```bash
npx expo start
```

4. **iPhone:** open the Camera app and point it at the QR code in the terminal, then tap the banner to open in Expo Go. **Android:** scan the QR code from inside Expo Go.

The app finds the API on your computer automatically (same address as the Expo server, port 4000). If the app says it can't reach MedFinder:
- Check the phone and computer are on the same Wi-Fi (not a guest network that isolates devices).
- On Windows, allow Node.js through the firewall on private networks (ports 4000 and 8081).
- On iPhone, allow Expo Go's "Local Network" permission (Settings → Expo Go).
- Or set `EXPO_PUBLIC_API_URL` in `mobile/.env` (see `.env.example`).

Press `w` in the Expo terminal to open the app in a browser instead.

### Demo accounts (created by `npm run seed`)

| App | Login | Password |
|---|---|---|
| Admin console | `admin@medfinder.gh` | `Admin@123` |
| Pharmacy web app | `adompharmacy@demo.medfinder.gh` | `Pharmacy@123` |
| Pharmacy waiting for approval | `spintex@demo.medfinder.gh` | `Pharmacy@123` |
| Patient app | `0241234567` | `Patient@123` |

In development the OTP code is shown in the app and printed in the API console, so you don't need SMS. **Change the admin password before going live.**

### Tests

```bash
npm test
```

Runs an end-to-end API test of the full flow: pharmacy signs up → imports Excel/CSV stock → admin approves → patient signs up with OTP → searches → orders → pharmacy fulfils → patient tracks; plus restock alerts, the sync agent endpoint, feature switches, complaints and role checks.

---

## Linking a pharmacy's Excel / Access database

**One-off or occasional updates:** Pharmacy portal → *Import / link database* → drop the file → check columns → *Import*.

**Automatic sync:** on the computer that holds the stock file:

```bash
cd tools/stock-sync-agent
```

```bash
node sync.js --api https://YOUR-SERVER/api --key YOUR_SYNC_KEY --file "C:\Pharmacy\stock.xlsx"
```

The sync key is in the pharmacy portal. Use `--table Stock` for Access databases with several tables, `--mode replace` if the file is the complete stock list, and `--once` to run from Windows Task Scheduler instead of staying open. See [tools/stock-sync-agent/README.md](tools/stock-sync-agent/README.md).

---

## Hosting online

The patient app (web version), pharmacy portal and admin console publish to GitHub Pages and the API to Render (free tier). To test all three together, follow [docs/TESTING.md](docs/TESTING.md). Setup takes a few clicks; see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#quick-hosted-demo-render-api--github-pages-web-apps).

## Security and privacy

- Sign-up and password-reset codes are emailed (Brevo), never shown by a production server.
- Strong-password rules, account lockout after repeated wrong passwords, and per-device sessions you can sign out.
- Optional two-step login (authenticator app + backup codes) for patients, pharmacies and admins.
- Prescriptions and insurance cards are stored encrypted (AES-256-GCM); every view is logged.
- Security log for admins; data export, account deletion and consent tracking for patients.
- [Privacy Policy](site/privacy.html) · [Terms](site/terms.html) · [Architecture](docs/ARCHITECTURE.md)

## Notifications on phones and browsers (setup)

Browser notifications work with no setup: the server makes its Web Push keys the first time they're needed. Phone notifications need Firebase:

1. Create a free Firebase project ("MedFinder", Google Analytics off) and add an Android app with the package `gh.medfinder.app`.
2. Download `google-services.json` and save its contents as the GitHub secret `GOOGLE_SERVICES_JSON`. The APK build adds it; without it the APK is built without phone notifications.
3. In Firebase, *Project settings → Service accounts → Generate new private key*, and save the whole JSON as `FIREBASE_SERVICE_ACCOUNT` on Render. Without it phones are skipped and browsers still get notifications.
4. Publishing on the Play Store is a separate step in Google Play Console (a one-off $25 fee, then a closed test with 12 testers for 14 days for a new personal account). Firebase doesn't publish anything.
5. For iPhones: an Apple Developer account, an APNs key uploaded to Firebase, and an iOS build. Until then iPhone users add the website to their Home Screen.

## Going to production

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). In short: set `JWT_SECRET`, `ADMIN_EMAIL`/`ADMIN_PASSWORD` and `CORS_ORIGINS`; add the email and encryption keys (see "Email codes and encryption" in the deployment guide) and a payment provider for subscriptions/MoMo; build the web apps; and build the mobile app with EAS.
