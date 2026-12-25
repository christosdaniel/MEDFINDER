# Phase 2: Order with a prescription — design

Date: 2026-12-25 · Status: revised 2026-12-25 — owner chose not to block ordering (patients may lose their note)
Builds on: `2026-12-24-security-privacy-design.md` (encrypted private files, audit log, retention).

## Intent

A patient with a doctor's prescription (or a photo of the medicine box) takes a photo or
uploads a file, lists what's on it, sees which pharmacies have those medicines, and orders
from one of them — without walking from pharmacy to pharmacy. Pharmacies stay within the
rules: for prescription-only medicines the pharmacist always makes and records the decision,
with the prescription in front of them when the patient attached one.

## Goals

1. **Upload**: "Order with a prescription" on Home and Search. Take a photo, pick an image, or
   pick a PDF (≤ 8 MB). Stored encrypted (phase-1 private files, kind `prescription`).
2. **List the medicines**: the patient searches and picks each medicine and quantity.
   When paid AI is on (`AI_NO_TRAINING=true` and an AI key set), the app first suggests the
   list from the photo; the patient checks and edits it. Otherwise the list starts empty.
3. **Compare pharmacies**: pharmacies that stock any of the medicines, those with *all* of
   them first, then by distance. Each shows total price for what it has, distance, delivery
   offer, and which items it's missing (or has too few of).
4. **Order**: the patient picks one; checkout opens with those items and the prescription
   attached. They may order just what that pharmacy has.
5. **No blocking** (owner decision): patients can order any medicine, with or without a
   prescription — they may have lost the note. When the cart has a prescription medicine,
   checkout shows an optional "Attach your prescription" card (pick saved / upload new) that
   says it helps the pharmacy confirm faster; "Place order" works either way. Over-the-counter
   orders look exactly as today.
6. **Pharmacist decision**: on an order with a prescription medicine, the pharmacy sees the
   prescription (image inline, PDF opens) or a clear "No prescription attached" notice. Before
   accepting it records one decision: **Prescription checked** (when attached) or **Approved by
   pharmacist** (no note — e.g. they'll assess the patient at pickup or by phone), or
   **Decline** with a reason (unreadable, expired, doesn't match, prescription needed, other +
   note), which cancels the order. The patient is notified either way.
7. **Reuse**: Profile → "My prescriptions" lists saved prescriptions (date, optional label,
   thumbnail via the private file); open, use again for a new order, or delete.

## Non-goals

- Pharmacies sending price quotes back (patient chooses from live stock instead).
- Splitting one prescription across several pharmacies in a single checkout (patient can
  place a second order for the missing items).
- Doctor or e-prescription integration; refill reminders.
- AI reading on the free Gemini plan.

## Anti-goals (failure even if it "works")

- A prescription photo reaching any third party that may train on it, or anyone other than
  the patient, admins, and the pharmacy the order went to.
- A prescription-only medicine leaving a pharmacy without a recorded pharmacist decision.
- Stopping a patient from ordering because they don't have the note with them.
- Ordering over-the-counter medicines getting harder.

## Constraints

- Reuse phase-1 pieces: `modules/files` (encryption, type sniffing, EXIF stripping, 404 on
  forbidden), audit event bus, retention/deletion, modular-monolith layout
  (`modules/prescriptions` with repository / service / routes; DI from `app.js`).
- Medicines already carry `requires_prescription` (admin-editable, stock import maps it).
- Orders stay single-pharmacy; stock is deducted when the pharmacy accepts (unchanged).
- Mobile already has `expo-image-picker`; PDF picking needs `expo-document-picker`.
- Older APKs keep working unchanged (no prescription is ever required).

## Approaches considered

(Owner first approved blocking prescription medicines without an upload, then changed it: no
blocking, pharmacist decides. The approach below is unchanged.)

1. **Patient lists medicines, app compares live stock, pharmacist checks the document**
   (chosen). Works today with no AI; fits the existing one-pharmacy order and stock model;
   AI suggestion slots in later without changing the flow.
2. **Broadcast the prescription to nearby pharmacies and let them quote.** Mirrors walking in,
   but sends the photo to many pharmacies (privacy), patients wait for replies, and pharmacies
   need a new quoting workflow.
3. **AI reads the prescription and orders automatically.** Fastest when it works, but blocked
   on paid AI by the privacy decision, and misreads would go straight into orders.

## Design

### Data
- `prescriptions`: id, patient_id, file_id → private_files, label (≤ 60), created_at, deleted_at (file removed on delete).
- `orders` gains: prescription_id (nullable), rx_status (`none` | `pending` | `checked` |
  `approved_without` | `rejected`), rx_reason, rx_checked_at. `rx_status` is `pending` when any
  line needs a prescription (attached or not), else `none`.
- File policy for kind `prescription`: owner, admins, and a pharmacy that has an order with
  that prescription attached (any status). Every open is audited (phase 1).

### API (patient)
- `POST /patient/prescriptions` (multipart file, optional label) → `{ id, fileId, createdAt, suggestions? }`.
- `GET /patient/prescriptions`, `DELETE /patient/prescriptions/:id`: refused while attached to an
  active order; otherwise the encrypted file is deleted for good and past orders show
  "Prescription deleted by the patient".
- `POST /patient/prescriptions/:id/read` → suggested `[{ medicineId, name, strength, quantity }]`
  — only when paid AI is on; otherwise `{ available: false }`. Strategy: `manual` vs `ai` reader.
- `POST /patient/prescriptions/match` `{ items:[{medicineId, quantity}], lat?, lng? }` → pharmacies
  with `{ pharmacy, distanceKm, hasAll, lines:[{medicineId, price, available, short}], total }`.
- `POST /patient/orders` accepts an optional `prescriptionId` and refuses a prescription the
  patient doesn't own. Prescription medicines are never refused for lack of one.

### API (pharmacy)
- Order detail includes `rx: { status, reason, fileId, checkedAt }` and per-line `requiresPrescription`.
- `POST /pharmacy/orders/:id/prescription { decision: 'checked' | 'approved_without' | 'rejected', reason?, note? }`
  (`checked` only when one is attached; `approved_without` only when none is).
  Rejected → order cancelled with the reason, patient notified. Accepting an order whose
  `rx_status` is `pending` is refused ("Record your prescription decision first").
- Audit events: `prescription.uploaded`, `prescription.checked`, `prescription.approved_without`, `prescription.rejected`.

### Mobile
- Entry buttons on Home and Search → `prescription/new` (camera / photo / PDF) →
  `prescription/[id]` list builder (search + quantity; AI suggestions when available) →
  "Find pharmacies" → results list → checkout prefilled with pharmacy, items and prescription.
- Checkout: when the cart has a prescription medicine, an optional "Attach your prescription"
  card (pick saved / upload new); ordering works without it.
- Order screen shows prescription status (waiting for check / checked / rejected + reason).
- Profile → "My prescriptions".

### Pharmacy portal
- Orders list: a "Prescription" badge on orders that need a decision ("no note" when none attached).
- Order page: prescription viewer (image inline; PDF in a new tab) loaded with the signed-in
  token (blob URL, never a public link), or "No prescription attached"; decision buttons
  ("Prescription checked" / "Approve without prescription", "Decline"); Accept is disabled until
  a decision is recorded.

### Privacy and retention
- Deleting an account deletes its prescriptions and files (extends phase-1 deletion/export:
  export lists prescriptions without file bytes).
- AI reading only when `AI_NO_TRAINING=true`; the privacy page already describes this.

## Left to the builder (my calls)
- Match ranking: has-all first, then fewest missing, then distance (when location given), then total.
- Thumbnails: the list shows a generic document icon for PDFs; images load through the private file endpoint.
- Max 20 saved prescriptions per patient; label optional.
- Results show at most 20 pharmacies.
