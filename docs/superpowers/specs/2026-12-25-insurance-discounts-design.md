# Health insurance cards and medicine discounts: design

Phase 3 of the plan set in `2026-12-24-security-privacy-design.md`.

## Intent

The owner asked for this: patients can add a health insurance card, MedFinder checks it,
and pharmacies can run discounts or promos on chosen medicines. A checked card can get
the patient a discount too. The aims are cheaper medicine for patients, a reason for
pharmacies to run offers on MedFinder, and a reason for patients to add a card.

Owner's choice (25 Dec 2026): **a verified card unlocks a pharmacy's "insured price"**.
The insurer is not involved: no claims, no co-pay, no insurer payouts.

Earlier decisions that still hold: adding insurance is optional, at sign-up or later in
the account. MedFinder admins check cards by hand for now. Automatic NHIS checking may
come later through a partnership with NHIA.

## Goals

- A patient adds one insurance card in Profile and sees its status.
- Admins check each card from its photo and approve it or say why it isn't accepted.
- A pharmacy can put a discount on any stock item, either for everyone (a sale) or for
  verified insured patients only, with an optional end date.
- Patients see the discounted price wherever prices are shown, and pay it.
- Pharmacies see the discount on each order line. Their payout and MedFinder's
  commission are worked out from what the patient actually paid.

## Non-goals (not in this phase)

- Insurance claims, co-pays, the insurer paying the pharmacy, a list of insurers each
  pharmacy accepts.
- Automatic NHIS checking.
- Promo codes, vouchers, "buy 2 get 1", or discounts on the delivery fee.
- More than one discount on the same item at a time, or discounts that add up.
- Discounts set in the stock import file (CSV): discounts are set in the portal only.

## Anti-goals (would make this a failure even if it works)

- A pharmacy, rider or other patient seeing a card photo or member number.
  Pharmacies only ever learn "this order used the insured price".
- A price the patient didn't see being charged, or a discount being faked from the app.
- Sign-up getting heavier: the card stays optional. My call: the sign-up form doesn't change;
  instead, Profile shows a small notice "Add your insurance card" until a card is added or
  the notice is dismissed.
- An expired card still giving the insured price.

## Approaches considered

1. **The insured price unlocked by a verified card (chosen).** The pharmacy offers the
   discount, MedFinder only checks the card is real and current. It's small, needs no
   insurer, and pharmacies decide what they can afford.
2. **The insurer pays part of the bill (like NHIS).** Patient pays their share, the
   pharmacy claims the rest. Needs per-pharmacy insurer lists, checking the card at
   handover, and an "owed by insurer" part in payouts. Deferred: it depends on each
   pharmacy's agreements with insurers.
3. **A MedFinder-funded discount for insured patients.** MedFinder pays the difference.
   Rejected: MedFinder has no budget for it, and it takes the decision away from
   pharmacies.

How it's stored, my calls (the owner left the "how" to me):
- The discount lives on the stock item itself (one discount per item), not in a separate
  promotions table. It's the simplest thing that matches "one discount per item". A
  promotions table can come with promo codes if they're ever wanted.
- The pricing rule sits in one place on the server (a small `modules/pricing` module
  with one function). Every price the API returns and every order total use it.

## Patients (mobile app and web app)

**Profile → "Health insurance"** (new item, below "My prescriptions").

- No card yet: "Add your health insurance card to get insured prices at pharmacies that
  offer them." and an **Add card** button.
- The form asks for:
  - Insurer: NHIS, GLICO, Acacia, Nationwide, Premier, Other (Other asks for the name).
  - Member number.
  - Expiry date.
  - A photo of the front, from the camera or a file, the same way as prescriptions.
    A photo of the back is optional.
- After sending, the status shows:
  - *Being checked*: "We usually check cards within a day."
  - *Verified until 31 Mar 2027*.
  - *Not accepted*, with the admin's reason and a **Try again** button.
  - *Expired on …*, with **Update card**. This shows once the expiry date has passed,
    without anyone acting.
- **Remove card** deletes the card and its photos.
- One card per patient. Adding a new one replaces the old one, whose photos are deleted.
  The new card starts as *Being checked* again.
- The patient gets a notification when the card is approved or not accepted.

**Prices everywhere** (home feed, search results, a medicine's pharmacy list, a
pharmacy's stock, cart, checkout):

- A sale for everyone shows ~~GH₵ 24.00~~ **GH₵ 20.00** with the tag "Sale".
- An insured price, for a patient with a verified card, shows ~~GH₵ 24.00~~
  **GH₵ 21.60** with the tag "Insured price".
- An insured price, for anyone else, shows **GH₵ 24.00** and below it
  "GH₵ 21.60 with verified insurance". Tapping it opens Health insurance.
- "Cheapest" and "sort by price" use the price this patient would pay.
- If a sale ends, or a card expires, between adding to cart and checkout, checkout
  shows the price that will actually be charged before **Place order**.

## Admin console

- A new **Insurance cards** page lists cards that are *Being checked*, oldest first.
  A filter shows all cards.
- Each card shows the patient's name and phone, the insurer, member number, expiry and
  the photo. Opening the photo is logged, as with prescriptions.
- **Approve** needs nothing more. **Not accepted** needs a reason, picked from a list or
  typed:
  - "Photo is unclear"
  - "Card has expired"
  - "Details don't match the card"
  - "Name doesn't match your account"
- The patient's page in the admin console shows their card status.
- An admin can later mark a verified card as not accepted (for example if it turns out to
  be false), with a reason. The patient is told, and the insured price stops at once.

## Pharmacy portal

Each item in **Stock** gets a **Discount** setting:

- Type: a percent off (1–90%) or a new price (more than GH₵ 0 and less than the normal
  price).
- For: *Everyone* or *Insured patients only*.
- Ends: optional date. The discount stops at the end of that day, Ghana time.
- The stock list shows the discount next to the price ("−10% insured", "Sale GH₵ 20.00").
  **Remove discount** clears it.
- If the normal price is later changed, a percent discount follows it. A new-price
  discount that's no longer below the normal price stops applying, and the stock list
  says so.

On orders, each line shows what was paid and, when discounted, the normal price and the
tag: "GH₵ 21.60 (insured price, was GH₵ 24.00)". The pharmacy never sees the card.

## Server rules

- One pricing function: `priceFor(item, { insured, now })` returns the price to charge,
  the normal price and the tag (`sale`, `insured`, or none). For a patient with no
  verified card, it also returns the insured price, which the app uses for the hint.
- A percent discount is rounded to the nearest pesewa (GH₵ 0.01).
- "Insured" means the patient has a card with status verified and an expiry date of today
  or later (Ghana time). The server works this out on every request, so an expired card
  stops counting on its own.
- When an order is placed, the server prices every line again with `priceFor`. The app's
  numbers are never trusted. Each order line records the price paid, the normal price
  and the tag, so later changes to the discount don't change past orders.
- Payments and payouts already use the order total, so commission is on what was paid.
- Card photos are stored in the existing encrypted file store as kind `insurance_card`.
  Only the patient and admins can open them; there is no rule for pharmacies. The member
  number is stored encrypted too, using the same key.
- Every approve, reject, add and remove is written to the audit log.
- Card uploads use the same size and type limits and rate limit as prescriptions.

## Privacy

- The Privacy Policy section "Prescriptions and insurance cards" now describes the live
  feature:
  - who can see a card (the patient and MedFinder staff who check it);
  - that pharmacies only learn an order used an insured price;
  - that a card is deleted when the patient removes it or deletes their account.
- The policy version changes, so everyone accepts the update once.
- "Download my data" includes the card details and its status, but not the photo files.
  Photos can be viewed in the app. This is the same as for prescriptions.
- Deleting the account deletes the card and its photos.

## Left to the builder

- Exact layout of the discount setting in the Stock page, and of the price tags, following
  the existing look of each app.
- Whether the card form is one screen or two, as long as the fields above are asked for.
- How the app learns its own card status (the patient's profile, or a separate call).
- Test data: the demo seed may include one sale and one insured price so the feature is
  visible in demos.

## Owner steps after merge

- None needed to turn it on. The encryption key is already set for prescriptions.
- Tell pharmacies about the Discount setting.
