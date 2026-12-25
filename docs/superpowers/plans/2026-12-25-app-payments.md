# Paying in the app — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Patients pay for orders in the app (MoMo or card) through Paystack, the money goes straight to the pharmacy's sub-account, refunds are automatic, and cash stays only where a trusted person collects it.

**Architecture:** New `backend/src/modules/payments` module (Repository, Strategy for the gateway: Paystack or Fake, Observer for refunds on `order.cancelled`, DI in `index.js`). Orders gain an `awaiting_payment` status hidden from pharmacies. The Expo app opens Paystack's page with `expo-web-browser`; the server confirms every payment with Paystack itself.

**Tech Stack:** Node 22 ESM, Express 5, Postgres/PGlite, `node:test`; Expo SDK 58 (React Native + web); React + Vite portals.

**Spec:** `docs/superpowers/specs/2026-12-25-app-payments-design.md`

## Global Constraints

- Money to Paystack in pesewas: `Math.round(total * 100)`; currency `GHS`.
- Paystack receives only: amount, currency, our reference, the patient's email, `metadata: { orderId }`. Never medicine names, prescriptions or addresses.
- Paystack's fee is borne by the pharmacy sub-account (`bearer: 'subaccount'`); the patient pays exactly `subtotal + delivery_fee`.
- An order becomes paid only after our server verified it with the gateway and the confirmed amount (pesewas) and currency equal the payment row's.
- Webhook: HMAC-SHA512 of the raw body with `PAYSTACK_SECRET_KEY`, hex, compared in constant time to `x-paystack-signature`; otherwise 401. Handling is idempotent.
- Secret key only in env `PAYSTACK_SECRET_KEY`. Gateway choice: key set → Paystack; no key and not production → Fake; no key in production → none (online payments unavailable).
- Feature flag `online_payments` ("Payments in the app"), audience `patient`, **default off**.
- Setting `commission_percent`, default `'0'`, number 0–30, admin-editable.
- Payout account numbers stored with `encryptText`; only the last 4 digits are ever returned.
- Linking/changing a payout account needs the account password, and the 2FA code when 2FA is on; audit `payout.account_changed`; email the pharmacy.
- Unpaid orders expire after 30 minutes (status `cancelled`, event note "Not paid in time").
- Old clients keep working: `paymentMethod` `'cash'` and `'momo'` (when `momo_payments` is on) are still accepted.
- New pharmacy column `rider_collects_cash INTEGER NOT NULL DEFAULT 1`; cash on delivery is refused when it is 0.
- Return URLs (`returnTo`) must start with `medfinder://`, `exp://`, or an origin in `CORS_ORIGINS` (or any `http://localhost:` when not production); stored on the payment row, never taken from the query string on return.
- Copy (exact): status text `awaiting_payment` → "Waiting for payment"; event note on payment → "Paid in the app"; patient refund note → "Refund started. It can take a few days to reach your MoMo or card."
- Commits end with the session's Co-Authored-By and Claude-Session lines; no model names.

## Review Focus

1. The same Paystack event delivered twice (webhook + return + verify racing) → the order is confirmed once, one notification, one receipt.
2. A payment confirmed after the order expired or was cancelled → refunded automatically, the order stays cancelled.
3. An `awaiting_payment` order is invisible to its pharmacy: list, counts, detail (404), dashboard numbers, status changes.
4. A payment whose confirmed amount or currency differs → not marked paid, `payment.mismatch` audited.
5. A refund the gateway rejects → `refund_failed`, visible on the admin Payments page, order says "Refund in progress".

Each has a test in the task that owns the code.

---

### Task 1: Gateway strategy, tables, config

**Files:**
- Create: `backend/src/modules/payments/gateway.js`, `paystack.gateway.js`, `fake.gateway.js`
- Modify: `backend/src/schema.js`, `backend/src/config.js`, `backend/src/db.js` (flag + setting), `render.yaml`
- Test: `backend/test/payments-gateway.test.js`

**Interfaces:**
- Produces: `createGateway(config, { fetch })` → gateway or `null`. Every gateway has `name` and:
  - `initialize({ amount, email, reference, subaccount, callbackUrl, metadata })` → `{ url }`
  - `verify(reference)` → `{ status: 'success'|'failed'|'abandoned'|'pending', amount, currency, fees, channel, paidAt }`
  - `refund(reference)` → `{ status: 'pending'|'processed'|'failed' }`
  - `listBanks(type)` (`'mobile_money'|'bank'`) → `[{ code, name }]`
  - `resolveAccount({ bankCode, accountNumber })` → `{ accountName }` or `{ accountName: null }`
  - `createSubaccount({ businessName, bankCode, accountNumber, percentage })` → `{ code }`
  - `updateSubaccount(code, { bankCode, accountNumber, percentage })` → `{ code }`
  - `checkSignature(rawBody, signature)` → boolean
- Fake extras: `fake.calls` (array of `{ op, args }`), `fake.complete(reference, { success = true, amount, currency })`, `fake.failRefunds = true`.
- Tables (`schema.js`, before the RLS block):
  - `payments(id SERIAL PK, order_id INT REFERENCES orders(id) ON DELETE CASCADE, reference TEXT UNIQUE NOT NULL, amount_pesewas INT NOT NULL, currency TEXT NOT NULL DEFAULT 'GHS', commission_percent NUMERIC NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'initialized', channel TEXT, gateway_fee_pesewas INT, return_to TEXT, paid_at TIMESTAMPTZ, refund_status TEXT, created_at, updated_at)` + index on `order_id`.
  - `pharmacy_payout_accounts(pharmacy_id INT PK REFERENCES pharmacies(id) ON DELETE CASCADE, type TEXT NOT NULL, bank_code TEXT NOT NULL, bank_name TEXT, account_number_enc TEXT NOT NULL, last4 TEXT NOT NULL, account_name TEXT, subaccount_code TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`.
  - `orders` add `paid_at TIMESTAMPTZ`, `payment_channel TEXT`, `payment_reference TEXT`; `pharmacies` add `rider_collects_cash INTEGER NOT NULL DEFAULT 1` (both `ADD COLUMN IF NOT EXISTS`).
- `config.paystack = { secretKey: process.env.PAYSTACK_SECRET_KEY || '' }`.

- [ ] **Step 1: Write failing tests** — `paystack initialize sends pesewas, subaccount and bearer, and no medicine data` (stub `fetch` records the request: `POST https://api.paystack.co/transaction/initialize`, `Authorization: Bearer sk_test_x`, body has `amount`, `currency:'GHS'`, `subaccount`, `bearer:'subaccount'`, `callback_url`, `metadata.orderId`; returns `data.authorization_url` as `url`); `paystack verify maps status, amount, fees, channel`; `paystack refund posts the transaction reference`; `checkSignature accepts the right HMAC and rejects a wrong one`; `createGateway picks paystack with a key, fake without one outside production, null in production`; `fake.complete then verify returns success with the amount`; schema test: tables and columns exist, `online_payments` flag is off, `commission_percent` is `'0'`.
- [ ] **Step 2: Run** `node --test test/payments-gateway.test.js` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the three gateway files (Paystack: `GET /transaction/verify/:ref`, `POST /refund {transaction}`, `GET /bank?country=ghana&type=…`, `GET /bank/resolve?account_number&bank_code`, `POST /subaccount {business_name, settlement_bank, account_number, percentage_charge}`, `PUT /subaccount/:code`; non-2xx → `HttpError(502, 'The payment service is not responding. Try again in a minute.')`), tables, config, flag (`online_payments` default 0: extend the `enabled` expression in `init`), setting, and `PAYSTACK_SECRET_KEY` (`sync: false`) in `render.yaml`.
- [ ] **Step 4: Run** the test file and `npm test -w backend` — Expected: PASS.
- [ ] **Step 5: Commit** `payments: gateway strategy (Paystack, fake) and tables`

### Task 2: Pharmacy payout accounts and commission

**Files:**
- Create: `backend/src/modules/payments/payments.repository.js`, `payouts.service.js`, `payouts.routes.js`, `index.js`
- Modify: `backend/src/routes/pharmacy.js` (mount `/payouts`; `riderCollectsCash` in `profileRules`/`columnMap`/`pharmacyProfile`), `backend/src/routes/admin.js` (`commission_percent` allowed, 0–30; on change call `payouts.applyCommission()`), audit `AUDITED` list
- Test: `backend/test/payouts.test.js`

**Interfaces:**
- Consumes: Task 1 gateway.
- Produces: `payments/index.js` exports `paymentsRepo`, `payouts`, `getGateway()`, `setGateway(g)` (tests).
- Routes under `/api/pharmacy/payouts` (pharmacy auth):
  - `GET /banks?type=mobile_money|bank` → `{ banks }`
  - `POST /resolve { bankCode, accountNumber }` → `{ accountName }`
  - `GET /account` → `{ account: { type, bankCode, bankName, last4, accountName, linked } | null }`
  - `PUT /account { type, bankCode, bankName, accountNumber, password, code? }` → `{ account }`; wrong password → 400 "Password is incorrect"; 2FA on and wrong/missing code → 400 "Incorrect code"; account number 6–20 digits.
  - `GET /payments` → `{ payments: [{ orderCode, amount, fee, commission, net, status, refundStatus, paidAt }] }` (GH₵ numbers).
- `payouts.subaccountFor(pharmacyId)` → code or `null`; `payouts.applyCommission()`.
- Audit: `payout.account_changed` (details: `{ type, last4 }`).

- [ ] **Step 1: Failing tests** — `link a MoMo payout account: stored encrypted, only last 4 returned, subaccount created with the commission`; `changing it needs the password and the 2FA code when 2FA is on`; `change is audited and the pharmacy is emailed`; `commission change updates existing subaccounts`; `pharmacy can turn off rider collects cash`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.** Email via `identity.email.send({ to, subject: 'Your MedFinder payout account was changed', text, html })` naming the type and last 4 digits and "If this wasn't you, change your password and contact MedFinder."
- [ ] **Step 4: Run** file + full suite — Expected: PASS.
- [ ] **Step 5: Commit** `payments: pharmacy payout accounts and commission`

### Task 3: Checkout, pay, confirm

**Files:**
- Create: `backend/src/modules/payments/payments.service.js`, `payments.routes.js`, `jobs.js`
- Modify: `backend/src/routes/patient.js` (options endpoint, `online` method, pay/verify routes, no notifications for online orders until paid), `backend/src/routes/orders-common.js` (`ORDER_STATUS_TEXT.awaiting_payment`, `nextStatuses` empty for it, serialize `paidAt`, `paymentChannel`, `paymentReference`), `backend/src/routes/pharmacy.js` (exclude `awaiting_payment` from list, counts, detail, dashboard), `backend/src/app.js` (webhook with `express.raw` before `express.json`; mount `/api/payments`), `backend/src/server.js` (`startPaymentJobs(db)` every 5 min), audit list
- Test: `backend/test/payments.test.js`

**Interfaces:**
- `GET /api/patient/payments/options?pharmacyId=&method=` → `{ online: boolean, cash: boolean, cashText: 'Pay at pickup'|'Pay on delivery' }` (`online` = flag on && gateway && subaccount; `cash` = pickup || `rider_collects_cash`).
- `POST /api/patient/orders` accepts `paymentMethod: 'online'` → status `awaiting_payment` (event note "Waiting for payment"); `online` unavailable → 400 "Paying in the app isn't available for this pharmacy. Choose cash."; cash on delivery when `rider_collects_cash = 0` → 400 "`<name>` doesn't collect cash on delivery. Pay in the app or choose pickup."
- `POST /api/patient/orders/:id/pay { returnTo }` → `{ url }` (new payment row per attempt, reference `<code>-<n>`).
- `POST /api/patient/orders/:id/pay/verify` → `{ order }` after checking the latest payment with the gateway.
- `GET /api/payments/return?reference=` → verifies, then 302 to the payment row's `return_to` (HTML "You can go back to the MedFinder app." if none).
- `POST /api/payments/paystack/webhook` → 200 `{ ok: true }`; handles `charge.success`, `refund.processed`, `refund.failed`.
- Fake only (gateway name `fake`): `GET /api/payments/fake/checkout?reference=` (page with Pay / Fail buttons) and `POST /api/payments/fake/complete { reference, outcome }` → 302 to `/api/payments/return?reference=`.
- `payments.confirm(reference)` (idempotent): `UPDATE payments SET status='success' … WHERE reference=? AND status <> 'success' RETURNING *`; only the caller that flips it notifies. Order `awaiting_payment` → `pending`, `payment_status='paid'`, event "Paid in the app", notify pharmacy `new_order` and patient, receipt email (amount, order code, pharmacy name). Order already `cancelled` → mark paid and emit `order.cancelled` so Task 4 refunds.
- Bus events: `payment.confirmed`, `payment.mismatch` (both audited).
- `jobs.expireUnpaid(db)` cancels `awaiting_payment` orders older than 30 minutes.

- [ ] **Step 1: Failing tests** — `options: online only with flag, gateway and payout account; cash on delivery only when the rider collects cash`; `online order waits for payment and the pharmacy can't see it` (list, counts, detail 404, dashboard pending 0, status change 404); `gateway receives no medicine names or address`; `paying confirms the order once even if webhook, return and verify all arrive` (one `new_order` notification); `a wrong amount is not marked paid and is audited`; `webhook with a bad signature is refused`; `returnTo outside the allowed list is refused`; `unpaid orders expire after 30 minutes`; `old clients: cash and momo orders still work`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** file + full suite — Expected: PASS.
- [ ] **Step 5: Commit** `payments: pay in the app and confirm with the gateway`

### Task 4: Refunds

**Files:**
- Create: `backend/src/modules/payments/refunds.js`
- Modify: `backend/src/routes/patient.js` (cancel emits `order.cancelled`; awaiting-payment orders can be cancelled), `backend/src/routes/pharmacy.js` (rejected/cancelled emit it), `backend/src/modules/prescriptions/decision.js` (rejected emits it), `backend/src/routes/admin.js` (`GET /admin/payments`), `orders-common.js` (serialize `refundStatus`), audit list
- Test: add to `backend/test/payments.test.js`

**Interfaces:**
- Bus `order.cancelled` `{ orderId }` → `refunds.onOrderClosed(orderId)`: if the order's payment is `success` and `refund_status` is null → `gateway.refund`; `refund_status` `pending` (or `refunded` if processed at once); `payment_status` `refund_pending`/`refunded`; patient notified with the refund copy; audit `payment.refund_started`. Gateway error → `refund_failed`, audit `payment.refund_failed`.
- Webhook `refund.processed` → `refunded`; `refund.failed` → `refund_failed`.
- `GET /admin/payments?status=` → `{ payments: [{ orderCode, pharmacy, amount, status, refundStatus, channel, paidAt }] }`.

- [ ] **Step 1: Failing tests** — `refund when the pharmacy declines a paid order`; `refund when the prescription is declined`; `refund when the patient cancels`; `refund when the pharmacy cancels after accepting`; `payment arriving after expiry is refunded`; `a refund the gateway rejects shows as refund_failed to the admin`; `cash orders are never refunded`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** file + full suite — Expected: PASS.
- [ ] **Step 5: Commit** `payments: automatic refunds`

### Task 5: Patient app

**Files:**
- Modify: `mobile/package.json` (`expo-web-browser`, SDK 58 line, installed with npm in `mobile/`), `mobile/lib/api.ts` (order `paymentMethod` includes `'online'`, `paidAt`, `paymentChannel`, `paymentReference`, `refundStatus`), `mobile/app/checkout.tsx`, `mobile/app/order/[id].tsx`
- Create: `mobile/lib/payments.ts` — `payOrder(orderId): Promise<Order>` (POST pay with `returnTo = Linking.createURL('/order/' + id)`, `WebBrowser.openAuthSessionAsync(url, returnTo)`, then POST verify).

- Checkout: loads options; choices **Pay now in the app** (MoMo or card; default when available) and **Cash at pickup** / **Cash on delivery**; when a delivery order has neither, the text "Delivery isn't available from this pharmacy yet. Choose pickup." and the place button disabled. Button "Pay GH₵ X now" for online. After paying, go to the order page.
- Order page: `awaiting_payment` → "Waiting for payment" with **Pay now** and **Cancel order**; paid → receipt line "Paid GH₵ X by Mobile Money/card · ref …"; refund states "Refund started…" / "Refund in progress" / "Refunded".
- [ ] **Verify:** `cd mobile && npx tsc --noEmit` exit 0; Playwright on Expo web against a local API with the fake gateway: pay → order shows Paid; fail → Waiting for payment, then Pay now succeeds; cancel a paid pending order → Refunded. Light and dark screenshots.
- [ ] **Commit** `mobile: pay in the app`

### Task 6: Pharmacy portal and admin console

**Files:**
- Create: `pharmacy-web/src/pages/Payouts.tsx`, `admin-web/src/pages/Payments.tsx`
- Modify: `pharmacy-web/src/Layout.tsx` (nav "Payouts", route), `pharmacy-web/src/main.tsx` (route), `pharmacy-web/src/pages/Profile.tsx` (toggle "Our rider collects cash on delivery"), `pharmacy-web/src/pages/Orders.tsx` (badge "Paid in app", refund badge), `pharmacy-web/src/api.ts`, `admin-web/src/Layout.tsx`, `admin-web/src/main.tsx`, `admin-web/src/pages/Settings.tsx` (commission field)

- Payouts page: current account (type, name, •••• last 4) or "No payout account yet — patients can only pay you in cash"; form: type (Mobile Money / Bank), network or bank (from `/banks`), number, "Check name" (resolve), password, 2FA code field when 2FA is on, **Save payout account**; payments table.
- [ ] **Verify:** `npm run typecheck`, both builds; Playwright: link a MoMo account (fake gateway), see •••• last 4; wrong password refused; paid order shows "Paid in app"; admin Payments page lists the payment; commission saved.
- [ ] **Commit** `portals: payouts, payments and commission`

### Task 7: Policies and docs

**Files:** `site/privacy.html` (Paystack in the third-party table and a Payments section: what it receives, no health data, refunds), `site/terms.html` (payments and refund rules), `backend/src/modules/privacy/policy-version.js` → `'2026-12-25'`, `backend/src/modules/privacy/privacy.service.js` (export includes `payments: [{ orderCode, amount, method, status, refundStatus, paidAt }]`), `docs/ARCHITECTURE.md` (payments module), `README.md` (feature lines + `PAYSTACK_SECRET_KEY`).
- [ ] **Failing test first** for the export field (`privacy export lists payments without card or account data`), then implement.
- [ ] **Verify:** `npm test -w backend` exit 0.
- [ ] **Commit** `docs: payments in the app`
