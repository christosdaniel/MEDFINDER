# Phase 2: Order with a prescription — design

Date: 2026-12-25 · Status: approved in conversation (owner: "yes block them, sounds right go ahead")
Builds on: `2026-12-24-security-privacy-design.md` (encrypted private files, audit log, retention).

## Intent

A patient with a doctor's prescription (or a photo of the medicine box) takes a photo or
uploads a file, lists what's on it, sees which pharmacies have those medicines, and orders
from one of them — without walking from pharmacy to pharmacy. Pharmacies stay within the
rules: prescription-only medicines are never sold without a prescription a pharmacist has checked.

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
5. **Blocking rule** (owner decision): an order containing any medicine marked
   "prescription needed" is refused unless a prescription is attached. Over-the-counter
   medicines (e.g. Paracetamol) order exactly as today, with no prescription. This applies to
   every way of ordering — the normal cart too: checkout asks the patient to attach a saved
   prescription or upload a new one when the cart has a prescription medicine.
6. **Pharmacist check**: the pharmacy sees the prescription on the order (image inline, PDF
   opens). It must mark **Prescription checked** before it can accept the order, or
   **Reject prescription** with a reason (unreadable, expired, doesn't match, other + note),
   which cancels the order. The patient is notified either way.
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
- A prescription-only medicine leaving a pharmacy without a recorded pharmacist check.
- Ordering over-the-counter medicines getting harder.

## Constraints

- Reuse phase-1 pieces: `modules/files` (encryption, type sniffing, EXIF stripping, 404 on
  forbidden), audit event bus, retention/deletion, modular-monolith layout
  (`modules/prescriptions` with repository / service / routes; DI from `app.js`).
- Medicines already carry `requires_prescription` (admin-editable, stock import maps it).
- Orders stay single-pharmacy; stock is deducted when the pharmacy accepts (unchanged).
- Mobile already has `expo-image-picker`; PDF picking needs `expo-document-picker`.
- Older APKs must keep working for OTC orders; they'll get a clear error for prescription
  medicines ("Update the app to order prescription medicines").

## Approaches considered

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
  `rejected`), rx_reason, rx_checked_at. `rx_status` is `pending` when any line needs a
  prescription, else `none`.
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
- `POST /patient/orders` accepts `prescriptionId`; refuses rx lines without one (400 with a
  clear message), and refuses a prescription the patient doesn't own.

### API (pharmacy)
- Order detail includes `rx: { status, reason, fileId, checkedAt }` and per-line `requiresPrescription`.
- `POST /pharmacy/orders/:id/prescription { decision: 'checked' | 'rejected', reason?, note? }`.
  Rejected → order cancelled with the reason, patient notified. Accepting an order whose
  `rx_status` is `pending` is refused ("Check the prescription first").
- Audit events: `prescription.uploaded`, `prescription.checked`, `prescription.rejected`.

### Mobile
- Entry buttons on Home and Search → `prescription/new` (camera / photo / PDF) →
  `prescription/[id]` list builder (search + quantity; AI suggestions when available) →
  "Find pharmacies" → results list → checkout prefilled with pharmacy, items and prescription.
- Checkout: when the cart has a prescription medicine, an "Attach prescription" card (pick
  saved / upload new) is required before "Place order".
- Order screen shows prescription status (waiting for check / checked / rejected + reason).
- Profile → "My prescriptions".

### Pharmacy portal
- Orders list: a "Prescription" badge on orders that need a check.
- Order page: prescription viewer (image inline; PDF in a new tab) loaded with the signed-in
  token (blob URL, never a public link), "Prescription checked" and "Reject" buttons; Accept is
  disabled until checked.

### Privacy and retention
- Deleting an account deletes its prescriptions and files (extends phase-1 deletion/export:
  export lists prescriptions without file bytes).
- AI reading only when `AI_NO_TRAINING=true`; the privacy page already describes this.

## Left to the builder (my calls)
- Match ranking: has-all first, then fewest missing, then distance (when location given), then total.
- Thumbnails: the list shows a generic document icon for PDFs; images load through the private file endpoint.
- Max 20 saved prescriptions per patient; label optional.
- Results show at most 20 pharmacies.
