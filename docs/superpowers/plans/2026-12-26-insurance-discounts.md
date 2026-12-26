# Insurance cards and medicine discounts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Patients add a health insurance card that admins check; pharmacies put a sale or an insured-only discount on stock items; every price and every order uses the right price.

**Architecture:**
- A new `modules/pricing` holds one pure function, `priceFor`. The public routes, the prescription matcher and order placement all call it.
- A new `modules/insurance` (repository, service, routes) stores one card per patient. The photos go in the existing encrypted file store as kind `insurance_card`, and the member number is encrypted with `encryptText`.
- The mobile app shows prices from the server's `price`/`was`/`tag`/`insuredPrice` fields. The portals edit discounts and review cards.

**Tech Stack:**
- Backend: Node 22 ESM, Express 5, pg or PGlite, multer, node:test.
- Patient app: Expo / React Native.
- Portals: Vite React.
- Browser checks: Playwright.

**Spec:** `docs/superpowers/specs/2026-12-25-insurance-discounts-design.md`

## Global Constraints

**Database**
- Discount columns on `inventory`:
  - `discount_kind` TEXT: `'percent' | 'price' | NULL`
  - `discount_value` DOUBLE PRECISION
  - `discount_for` TEXT: `'everyone' | 'insured'`
  - `discount_ends_on` DATE (NULL means no end)
- The discount counts while `today <= discount_ends_on`. "Today" is the UTC date, because Ghana is GMT+0 with no daylight saving.
- New `order_items` columns:
  - `list_price` DOUBLE PRECISION: the normal price, NULL when there was no discount.
  - `price_tag` TEXT: `'sale' | 'insured' | NULL`.
  - `unit_price` stays the price that was paid.

**Discount rules**
- Percent must be 1–90.
- A new price must be more than 0 and less than the normal price when it's saved.
- If a new price is no longer below the normal price, it stops applying (`active:false`).
- A percent discount is rounded to 2 decimals.

**Insurance cards**
- Insurers: `NHIS`, `GLICO`, `Acacia`, `Nationwide`, `Premier`, `Other`. "Other" requires `insurerOther`, 2–60 characters.
- Member number: 3–30 characters of letters, digits, spaces, `-` and `/`. It's stored encrypted.
- Expiry: `YYYY-MM-DD`, today or later when added. An earlier date gives "That card has expired. Check the expiry date."
- Card status: `pending | verified | rejected | expired`. The status `expired` is never stored: it's worked out when `status='verified'` and `expires_on < today`.
- "Insured" means `status='verified'` and `expires_on >= today`.

**Copy (exact)**
- Patient status lines:
  - "Being checked" with "We usually check cards within a day."
  - "Verified until {d MMM yyyy}"
  - "Not accepted" with the reason
  - "Expired on {d MMM yyyy}"
- Empty state: "Add your health insurance card to get insured prices at pharmacies that offer them."
- Profile notice: "Add your insurance card".
- Price tags: "Sale", "Insured price".
- Price hint: "{GH₵ x} with verified insurance".
- Admin reasons:
  - "Photo is unclear"
  - "Card has expired"
  - "Details don't match the card"
  - "Name doesn't match your account"
- Notifications:
  - Approved: title "Insurance card verified", body "You'll now see insured prices at pharmacies that offer them."
  - Rejected: title "Insurance card not accepted", body = the reason.
- Order line in the pharmacy portal: "GH₵ 21.60 (insured price, was GH₵ 24.00)". For a sale: "(sale, was …)".

**Privacy**
- Pharmacies never get the card, member number or photos. Register no `insurance_card` file policy, so only the owner and admins can open the photos (that's built in).
- Audit actions: `insurance.added`, `insurance.removed`, `insurance.approved`, `insurance.rejected`.
- The data download includes the card without photo bytes. Deleting the account removes the card and its files.
- `POLICY_VERSION` becomes `'2026-12-26'`.

## Review Focus

1. **A discount whose new price is no longer below the normal price** (the price was cut later) must charge the normal price. It must not charge the stale "discounted" price, which is now higher. Test in Task 1.
2. **A card that expires between browsing and ordering** must be charged the normal price at checkout. The server works it out with today's date and never trusts the app's price. Test in Task 3.
3. **A discount ending today** still applies all day today, and stops tomorrow. Test in Task 1.
4. **A rejected or expired patient re-adding a card**: the old files are deleted and the status goes back to pending. Test in Task 2.
5. **A pharmacy must never get insurance data**: a pharmacy token on `GET /api/files/:id` for a card photo gets 403 or 404. Test in Task 2.

---

### Task 1: Pricing rule and discount editing (backend)

**Files:**
- Create: `backend/src/modules/pricing/index.js`
- Modify: `backend/src/schema.js`, `backend/src/routes/pharmacy.js` (`invRow`, `POST`/`PATCH /inventory`)
- Test: `backend/test/pricing.test.js`

**Interfaces:**
- Produces:
  - `todayUtc(): string` (YYYY-MM-DD).
  - `priceFor(item: {price, discount_kind, discount_value, discount_for, discount_ends_on}, {insured: boolean, today?: string}) → {price: number, was: number|null, tag: 'sale'|'insured'|null, insuredPrice: number|null, discount: null | {kind, value, for, endsOn, active: boolean}}`
  - Rules:
    - `price` is what this viewer pays.
    - `was` is the normal price when discounted.
    - `insuredPrice` is set only when an active insured discount exists and the viewer isn't insured.
    - `discount` is for the portal and is always returned when the columns are set.
  - Inventory JSON (`invRow`) gains `discount: {kind, value, for, endsOn, active} | null` and `discountedPrice: number | null`.
- `PATCH /api/pharmacy/inventory/:id` accepts `discount: {kind, value, for, endsOn?} | null`. `null` removes the discount.

- [ ] **Step 1: Write the failing tests** in `backend/test/pricing.test.js`. They're pure tests of `priceFor`, plus HTTP tests with the app harness copied from `prescriptions.test.js`:
  - `percent sale applies to everyone`: price 24, percent 10, everyone → `{price: 21.6, was: 24, tag: 'sale'}`.
  - `insured discount needs insured`:
    - insured:false → `{price: 24, was: null, tag: null, insuredPrice: 21.6}`;
    - insured:true → `{price: 21.6, was: 24, tag: 'insured', insuredPrice: null}`.
  - `new price above normal price stops applying`: price 18, kind price, value 20 → `{price: 18, tag: null}` and `discount.active === false`.
  - `ends today still applies, tomorrow not`: endsOn = today → discounted; with `today` set to the next day → not discounted.
  - `rounds to pesewas`: price 9.99, percent 33 → 6.69.
  - `PATCH discount validates`:
    - percent 95 → 400 "Percent off must be between 1 and 90";
    - price 30 on a 24 item → 400 "The new price must be lower than GH₵ 24.00";
    - endsOn yesterday → 400 "The end date has passed";
    - a valid one → 200 with `item.discount.active === true` and `item.discountedPrice === 21.6`;
    - `discount: null` → `item.discount === null`.

- [ ] **Step 2: Run** `node --test backend/test/pricing.test.js`. Expected: FAIL, with the module not found.

- [ ] **Step 3: Implement.**
  - Add the four `ALTER TABLE inventory ADD COLUMN IF NOT EXISTS …` lines and the two `order_items` columns to the `SCHEMA` string.
  - Write `priceFor` and `todayUtc`.
  - Validate `discount` in the PATCH route, with these error messages:
    - "Percent off must be between 1 and 90"
    - "The new price must be lower than GH₵ {x}"
    - "The end date has passed"
    - "Choose who gets the discount"
  - Extend `invRow`.

- [ ] **Step 4: Run** `node --test backend/test/pricing.test.js`. Expected: PASS. Then run `npm test -w backend`. Expected: all pass.

- [ ] **Step 5: Commit** "pricing: discounts on stock items".

### Task 2: Insurance cards (backend)

**Files:**
- Create: `backend/src/modules/insurance/` with `insurance.repository.js`, `insurance.service.js`, `insurance.routes.js` and `index.js`.
- Modify:
  - `backend/src/schema.js` (table `insurance_cards`)
  - `backend/src/routes/patient.js` (mount `/insurance`)
  - `backend/src/routes/admin.js` (mount `/insurance`; `GET /patients` adds `insurance`)
  - `backend/src/modules/audit/audit.subscribers.js` (4 actions)
  - `backend/src/modules/privacy/privacy.service.js` (export and delete)
- Test: `backend/test/insurance.test.js`

**Interfaces:**
- Table `insurance_cards`:
  - `id SERIAL PRIMARY KEY`
  - `patient_id INTEGER NOT NULL UNIQUE REFERENCES patients(id) ON DELETE CASCADE`
  - `insurer TEXT NOT NULL`
  - `member_no_enc TEXT NOT NULL`
  - `expires_on DATE NOT NULL`
  - `front_file_id TEXT NOT NULL`
  - `back_file_id TEXT`
  - `status TEXT NOT NULL DEFAULT 'pending'`
  - `reason TEXT`
  - `decided_by INTEGER`
  - `decided_at TIMESTAMPTZ`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- Exports from `index.js`:
  - `insurance.isInsured(patientId: number|null) → Promise<boolean>`: false for null.
  - `insurance.forPatient(id)`: the patient JSON, or null.
  - `insurance.add(id, {insurer, insurerOther, memberNumber, expiresOn}, front, back?)`
  - `insurance.remove(id)`
  - `insurance.list({status: 'pending'|'all'})`
  - `insurance.decide(adminId, cardId, {decision: 'approve'|'reject', reason?}, ip)`
  - `insurance.statusOf(patientId) → status|null`
- Patient card JSON: `{insurer, memberNumber, expiresOn, status, reason, frontFileId, backFileId, createdAt}`. The admin JSON also has `id` and `patient: {id, name, phone}`.
- Routes:
  - `GET`/`POST`/`DELETE /api/patient/insurance`. The POST is multipart with the fields `front` (required) and `back` (optional), using a multer `.fields` with the `MAX_BYTES` limit.
  - `GET /api/admin/insurance?status=pending|all`: pending is oldest first.
  - `POST /api/admin/insurance/:id/decision`.

- [ ] **Step 1: Write the failing tests:**
  - `adds a card and reads it back`: status `pending`. `member_no_enc` in the DB is not equal to the plain number.
  - `validation`:
    - insurer `Foo` → 400;
    - `Other` without a name → 400;
    - member number `!!` → 400;
    - expiry yesterday → 400 "That card has expired. Check the expiry date.";
    - no front file → 400 "Add a photo of the front of the card".
  - `admin approves`: the patient's status becomes `verified`, a notification titled "Insurance card verified" is created, and `isInsured` is true.
  - `admin rejects needs a reason`: without one → 400; with "Photo is unclear" the patient sees `status: 'rejected'` and `reason: 'Photo is unclear'`.
  - `a verified card can be revoked`: reject after approve → `isInsured` false.
  - `expired shows as expired`: set `expires_on` to yesterday in the DB after approving → GET gives `status: 'expired'` and `isInsured` false. Approving an expired card → 400 "This card has expired".
  - `re-adding replaces the card`: the old front file row is gone, and the status is `pending` (Review Focus 4).
  - `pharmacy cannot open card photo`: a pharmacy token on `GET /api/files/{frontFileId}` → 403 or 404 (Review Focus 5).
  - `delete account removes card`: after `DELETE /patient/me`, there's no `insurance_cards` row and no `private_files` row with kind `insurance_card` for the patient.
  - `export includes card without photo bytes`: `GET /patient/privacy/export` → `insurance.insurer` is present, and there's no `ciphertext` key anywhere.

- [ ] **Step 2: Run** `node --test backend/test/insurance.test.js`. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - Store the files through `files.store({kind:'insurance_card', ownerType:'patient', ownerId, file})`. When a card is replaced or removed, call `files.remove` on the old file ids.
  - Use `notify('patient', id, 'insurance', title, body)` and `bus.emit` with the actions in Global Constraints.
  - Add the actions to the audit list.
  - In `deletePatient`, remove the card. The existing `files.removeAllFor('patient', id)` already covers the photos; check that it does.

- [ ] **Step 4: Run** the file, then `npm test -w backend`. Expected: all pass.

- [ ] **Step 5: Commit** "insurance: cards, admin checks".

### Task 3: Right price everywhere (backend)

**Files:**
- Modify:
  - `backend/src/routes/public.js`: `/home` offers and popular `minPrice`, `/medicines/search` `minPrice`, `/medicines/:id/pharmacies` lines, `cheapest` and price sort, `/pharmacies/:id` stock.
  - `backend/src/modules/prescriptions/match.js`
  - `backend/src/routes/patient.js`: order lines.
  - `backend/src/routes/orders-common.js`: the items serializer.
- Test: `backend/test/pricing.test.js` (append)

**Interfaces:**
- Consumes: `priceFor` and `todayUtc` (Task 1), and `insurance.isInsured` (Task 2).
- Produces:
  - Every public price line gets `price, was, tag, insuredPrice` (the old `price` key keeps its name, now meaning "what you pay").
  - Each order item gets `unitPrice, listPrice, priceTag`.
  - The public routes work out `insured` once per request, with `insurance.isInsured(optionalPatient(req))`.
  - `minPrice` and `cheapest` are worked out in JS from the in-stock lines using `priceFor`: run a second query for the inventory of the result medicine ids, instead of SQL `MIN(i.price)`.

- [ ] **Step 1: Write the failing tests:**
  - `public lines show sale and insured hint`: anonymous `/pharmacies/:id` → the sale item has `{price: 21.6, was: 24, tag: 'sale'}`, and the insured item has `{price: 24, insuredPrice: 21.6}`.
  - `insured patient sees insured price`: with the verified patient's token → `{price: 21.6, tag: 'insured'}`, and `/medicines/:id/pharmacies?sort=price` orders by that price.
  - `order charges insured price and records it`: verified patient → item `{unitPrice: 21.6, listPrice: 24, priceTag: 'insured'}`, and the order subtotal uses 21.6.
  - `expired card pays normal price` (Review Focus 2): set `expires_on` to yesterday → item `unitPrice: 24`, `priceTag: null`.
  - `search minPrice uses sale price`: `/medicines/search?q=…` → `minPrice: 21.6` for the sale medicine.

- [ ] **Step 2: Run.** Expected: FAIL.

- [ ] **Step 3: Implement** in the files listed. In the order transaction, price each line with `priceFor(inv, {insured})`. Here `insured` is worked out once before the transaction, from `req.user.id`.

- [ ] **Step 4: Run** `npm test -w backend`. Expected: all pass.

- [ ] **Step 5: Commit** "pricing: sale and insured prices in search, pharmacy pages and orders".

### Task 4: Patient app

**Files:**
- Create:
  - `mobile/app/insurance.tsx`
  - `mobile/lib/insurance.ts`: `getCard()` and `addCard(fields, front, back?)`, using the existing multipart upload helper (extend `uploadImage` to accept several files, or add a sibling helper), and `removeCard()`.
  - `mobile/components/Price.tsx`: `<Price line={{price, was, tag, insuredPrice}} size? />`.
- Modify:
  - `mobile/lib/api.ts`: types `PriceInfo` and `InsuranceCard`; `StockLine`, order items and match lines gain the price fields.
  - `mobile/components/cards.tsx`, `app/pharmacy/[id].tsx`, `app/medicine/[id].tsx`, `app/(tabs)/index.tsx`, `app/(tabs)/search.tsx`, `app/prescription/[id].tsx`: use `<Price>`.
  - `app/checkout.tsx`: when it opens, fetch `/pharmacies/{id}` and update the cart prices. If any changed, show the Notice "Prices changed since you added these items. You'll pay the prices shown." The cart item stores `was` and `tag` too.
  - `app/(tabs)/profile.tsx`: a "Health insurance" item after "My prescriptions", and a dismissible Notice "Add your insurance card" when there's no card. Dismissal is stored with `setItem('mf_ins_notice_off','1')`.
  - `app/order/[id].tsx`: show the tag and was-price on the lines.

- [ ] **Step 1: Write the browser check first.** Save it as `$SP/ins4.cjs` (the scratchpad, as in the location plan) against a local API and Expo web.
  - Register a patient and put a sale and an insured discount on two Adom Pharmacy items, through the pharmacy API.
  - Check that `/pharmacy/1` shows "Sale" and "with verified insurance".
  - Add a card on `/insurance`, using a PNG made with sharp. Expect "Being checked".
  - Approve it through the admin API, reload, and expect "Verified until" and the "Insured price" tag on `/pharmacy/1`.
  - At checkout the total uses the insured price.
  - Expect no page errors.
  - Take light and dark screenshots.
- [ ] **Step 2: Run it.** Expected: FAIL (no Health insurance screen).
- [ ] **Step 3: Implement** the files above.
  - The status copy is exact, from Global Constraints.
  - Dates are formatted with the existing `fmtDate`, or "d MMM yyyy" from lib/theme.
  - Buttons: **Add card** (no card yet), **Try again** (not accepted), **Update card** (expired) and **Remove card** (with a confirmation). The first three open the same form.
  - The insurer picker uses chips.
  - The expiry is a text field `YYYY-MM-DD`, with a hint, the same as other dates in the app.
- [ ] **Step 4: Run** `cd mobile && npx tsc --noEmit` and the browser check. Expected: tsc clean, and the check passes. Restart Expo with `--clear` before running.
- [ ] **Step 5: Commit** "mobile: health insurance card and discounted prices".

### Task 5: Pharmacy portal and admin console

**Files:**
- Modify:
  - `pharmacy-web/src/api.ts`: the inventory `discount` and `discountedPrice` types; order items `listPrice` and `priceTag`.
  - `pharmacy-web/src/pages/Stock.tsx`: a Discount control in the edit drawer and a badge in the list ("−10% insured", "Sale GH₵ 20.00", "Discount not applied: new price isn't below the normal price").
  - `pharmacy-web/src/pages/Orders.tsx`: line text as in Global Constraints.
  - `admin-web/src/pages/Patients.tsx`: an insurance status badge.
  - `admin-web/src/App.tsx`, or wherever the nav lives: an "Insurance cards" link.
- Create: `admin-web/src/pages/Insurance.tsx`.
  - A list with a pending/all filter.
  - The photo is loaded with `api.getBlob('/files/{id}')`, like `PrescriptionPanel`.
  - Approve, or Not accepted with the 4 preset reasons plus "Other reason" free text.

- [ ] **Step 1: Write the browser check** `$SP/portal5.cjs`:
  - In the pharmacy portal, set a 10% insured discount in Stock and see the badge.
  - In the admin console, open Insurance cards, see the pending card with its photo, and approve it; it leaves the pending list.
  - Expect no page errors.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run typecheck && npm run build -w pharmacy-web && npm run build -w admin-web` and the check. Expected: all pass.
- [ ] **Step 5: Commit** "portals: discounts and insurance checks".

### Task 6: Privacy policy, demo data, docs

**Files:**
- Modify:
  - `site/privacy.html`: rewrite the "Prescriptions and insurance cards" section for the live feature, as the spec's Privacy section says, and update the version line.
  - `backend/src/modules/privacy/policy-version.js`: `'2026-12-26'`.
  - `backend/src/seed.js`: one sale (10% everyone) and one insured price (15%) at Adom Pharmacy.
  - `docs/ARCHITECTURE.md`: rows for `modules/pricing` and `modules/insurance`, and the "insurance next" note becomes "insurance cards".
  - `README.md`: the insurance and discounts features.

- [ ] **Step 1:** Make the edits.
- [ ] **Step 2: Run** `npm test -w backend`. Expected: all pass. Any test that pins the policy version is updated in the same commit.
- [ ] **Step 3: Commit** "docs: insurance cards and discounts".

## Owner steps after merge

- Nothing to set up. Tell pharmacies about the Discount setting.
