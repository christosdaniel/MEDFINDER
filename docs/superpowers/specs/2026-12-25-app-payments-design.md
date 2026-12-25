# Paying in the app — design

Status: approach approved by the owner on 2026-12-25 ("Approve this approach"). This
document awaits their review.

## Why

Patients should be able to pay for medicine inside MedFinder with Mobile Money or a card,
instead of only paying cash to whoever hands the medicine over. Cash stays possible only
where someone trusted collects it: at the pharmacy counter, or a rider the pharmacy trusts
(and, later, riders working in the app). Ordering for someone else (the next piece of work)
depends on this: the sender pays in the app and the person receiving just gets the medicine.

The owner asked that the rights and policies of the people using MedFinder are respected.
That drives most of the rules below.

## Goals

- A patient can pay for an order in the app with MTN MoMo, Telecel Cash, AirtelTigo Money or
  a card, through Paystack.
- The money goes **straight to the pharmacy** that filled the order (Paystack split payment
  to the pharmacy's sub-account). MedFinder never holds patients' money.
- MedFinder can take a commission, set by the admin (starts at 0%).
- Refunds happen automatically when an order paid in the app does not go ahead.
- Patients see the exact price before paying and get a receipt.
- Pharmacies link a payout account (MoMo or bank) safely and see every payment and payout.

## Non-goals (this piece of work)

- The riders app (a later piece of work). Until then, "a trusted rider" means the pharmacy's
  own rider, which the pharmacy declares in its settings.
- Saved cards or one-tap payment.
- Partial refunds (for example, one medicine out of stock). The pharmacy declines and the
  patient re-orders, as today.
- Insurance discounts (phase 3; they reduce the amount charged here once they exist).
- Paying for pharmacy subscriptions in the app (the existing subscription page stays as is).

## Anti-goals (would make this a failure even if it works)

- Medicine names, prescriptions or other health information sent to Paystack.
- A patient charged more than the listed price plus delivery fee.
- An order shown as paid that was not paid (for example, because the app said so).
- A pharmacy's payout account changed quietly by someone who got into their account.
- A refund the patient has to chase.

## Approaches considered

1. **Straight to each pharmacy (chosen).** Paystack splits each payment: the pharmacy's
   sub-account gets its share the next working day, MedFinder gets the commission. No
   payouts to run by hand, and MedFinder never holds customers' money.
2. **MedFinder first, paying pharmacies weekly.** More control, but MedFinder holds
   customers' money: more bookkeeping, possible Bank of Ghana rules, and pharmacies wait.
3. **Hubtel instead of Paystack.** Same 1.95% fee and faster settlement, but splitting
   each payment across many pharmacies is less direct. Kept as a later option: the gateway
   is a Strategy, so a Hubtel version can be added without changing orders.

## How it works

### For the patient

1. Checkout shows **How do you want to pay?**
   - **Pay now in the app** (MoMo or card) — offered when online payments are on and the
     pharmacy has a linked payout account.
   - **Cash at pickup** — always offered for pickup.
   - **Cash on delivery** — offered only if the pharmacy says its own trusted rider collects
     cash ("Our rider collects cash" setting).
   - If a delivery order has no way to pay (no payout account and no trusted rider), the
     app says delivery isn't available from this pharmacy yet and offers pickup.
2. The total shown is the listed medicine price plus the delivery fee. Nothing is added.
3. On **Pay GH₵ X now**, the order is created as *awaiting payment* and Paystack's own
   payment page opens in an in-app browser. The patient approves the MoMo prompt with
   their PIN, or types card details on Paystack's page. MedFinder never sees card details or
   PINs.
4. Paystack sends the patient back to the app. The app shows "Confirming payment…" until
   our server has confirmed it with Paystack, then "Paid".
5. If they close the page or the payment fails, the order stays *awaiting payment* with
   **Pay now** and **Cancel order** buttons. Unpaid orders expire after 30 minutes and are
   cancelled automatically.
6. A paid order shows a receipt line: amount, MoMo or card, Paystack reference, time. A
   receipt email is also sent (amount, order code, pharmacy name; no medicine names).

### For the pharmacy

- Orders awaiting payment are **not shown** to the pharmacy. The order arrives (and the
  pharmacy is notified) only once paid, marked **Paid in app**.
- New **Payouts** page in the portal:
  - Link a payout account: MoMo (network + number) or bank (bank + account number). The
    account name Paystack returns is shown for the pharmacy to confirm.
  - Linking or changing it requires the account password, and the two-step code if that is
    on. The change is written to the security log and the pharmacy's email is told.
  - List of payments received: order, amount, Paystack fee, MedFinder commission, amount to
    the pharmacy, date.
- Settings: **Our rider collects cash on delivery** (on by default for pharmacies that offer
  delivery today, so nothing changes for them until they choose).
- Paystack's 1.95% fee comes out of the pharmacy's share (the sub-account bears the charge),
  like a card machine fee in a shop.

### For the admin

- Feature switch **Online payments** (off until the Paystack key is set).
- Commission percentage (default 0%), applied to new pharmacy sub-accounts and updated on
  existing ones when changed.
- Payments page: every app payment and refund with its status, for support questions.

### Refunds

Automatic, full refund through Paystack when an order paid in the app:
- is declined by the pharmacy, or its prescription is declined;
- is cancelled by the patient while still pending;
- is cancelled by the pharmacy after accepting.

The patient sees "Refund started — it can take a few days to reach your MoMo or card" and a
notification. A refund that Paystack rejects is shown to the admin to follow up; the
patient's order says "Refund in progress" until it is resolved.

## Rules that protect people

- **Server is the source of truth.** An order becomes paid only when our server has checked
  with Paystack (verify call, and/or Paystack's signed webhook). The amount and currency
  Paystack confirms must equal the order total in pesewas; otherwise it is not marked paid
  and the admin is alerted.
- **Webhook signatures** are checked (HMAC-SHA512 of the raw body with the secret key);
  unsigned or wrongly signed calls are refused. Handling is idempotent: the same event twice
  changes nothing.
- **What Paystack receives:** amount, currency (GHS), our payment reference, the patient's
  email (Paystack requires one), and our order id in metadata. Never medicine names,
  prescriptions, or the patient's address.
- **Payout details** (account number) are stored encrypted with the existing data key;
  only the last 4 digits are shown back.
- **Secret key** lives only in Render (`PAYSTACK_SECRET_KEY`), never in the apps or the repo.
- **Privacy policy** names Paystack as a processor and lists what it receives;
  `POLICY_VERSION` is bumped so every user sees and accepts the change once.
- **Terms** state the refund rules in plain words.
- Payment events go to the security log: payment confirmed, payment amount mismatch, refund
  started/failed, payout account linked/changed.

## Architecture

- New module `backend/src/modules/payments/`, following the existing pattern:
  - `gateway.js` — the Strategy interface: `initialize({amount, email, reference,
    subaccount, callbackUrl, metadata})`, `verify(reference)`, `refund(reference)`,
    `listBanks(type)`, `resolveAccount(...)`, `createSubaccount(...)`,
    `updateSubaccount(...)`, `checkSignature(rawBody, signature)`.
  - `paystack.gateway.js` — the Paystack version (REST over `fetch`).
  - `fake.gateway.js` — for tests and local runs without a key (payments "succeed" on a
    local confirm page).
  - `payments.repository.js`, `payments.service.js`, `payments.routes.js`, `index.js`.
- Tables: `payments` (order, reference, amount, status, channel, gateway fee, refund status,
  timestamps) and `pharmacy_payout_accounts` (pharmacy, type, bank/network code, encrypted
  account number, last 4, account name, Paystack sub-account code).
- Orders gain status `awaiting_payment` (hidden from pharmacies) and payment methods
  `cash` | `online`. Old orders with `momo` (paid to the pharmacy outside the app) stay
  readable.
- Refunds hook into the existing order status changes and the prescription decision.
- An expiry job (the existing retention/clean-up runner) cancels unpaid orders after 30
  minutes.
- Mobile: `expo-web-browser` opens Paystack's page; the callback returns to the app's
  `medfinder://` scheme (web build: back to the web app's order page).

## Constraints

- Money is handled in pesewas (integers) when talking to Paystack.
- The live API deploys from this branch; changes must not break the current APK: old
  clients sending `paymentMethod: 'cash'` or `'momo'` keep working.
- This session cannot reach `api.paystack.co` today; Paystack calls are tested against
  the fake gateway, and in test mode once the host is allowed and a test key is saved.

## Left to the builder

- Screen layouts and wording beyond what is stated here.
- How Paystack refunds interact with split payments is to be checked in Paystack test mode
  before going live; if refunds come out of MedFinder's main balance, the admin page shows
  the balance needed.

## What the owner needs to do

1. Open a Paystack account (test mode works at once; live payments need business
   registration documents).
2. Save the secret key in Render as `PAYSTACK_SECRET_KEY` (test key first).
3. Allow this session to reach `api.paystack.co` so the real flow can be tested.
4. Decide the commission (can stay 0%).
5. Ask pharmacies to link their payout accounts.
