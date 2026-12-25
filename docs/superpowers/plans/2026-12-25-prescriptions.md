# Order with a Prescription — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Patients upload a prescription (photo/image/PDF), list its medicines, compare pharmacies that stock them, and order; pharmacies record a prescription decision before accepting any order containing a prescription medicine. Ordering is never blocked.

**Architecture:** New module `backend/src/modules/prescriptions` (repository / service / routes / reader strategy) wired from `app.js`, reusing phase-1 `modules/files` (encrypted storage + policies), the event bus (audit), and `routes/orders-common.js`. Mobile gets new `app/prescription/*` screens; pharmacy portal gets a viewer + decision buttons in the order drawer.

**Tech Stack:** Node 22 ESM, Express 5, Postgres/PGlite, node:test; Expo Router (React Native + web), `expo-image-picker`, `expo-document-picker`; Vite + React (pharmacy-web, web-shared).

**Spec:** `docs/superpowers/specs/2026-12-25-prescriptions-design.md`

## Global Constraints

- Ordering is never refused for lack of a prescription (owner decision).
- Files: kind `prescription`, image or PDF, max 8 MB (`MAX_BYTES`), encrypted; 404 for missing *and* forbidden.
- Who may open a prescription file: the owning patient, admins, and a pharmacy that has an order with that prescription attached.
- AI reading only when `config.aiNoTraining === true` and an AI key is configured; otherwise `{ available: false }`.
- Max 20 saved prescriptions per patient; label ≤ 60 chars; match results ≤ 20 pharmacies.
- Ranking: has-all first, then fewest missing, then distance (when lat/lng given), then total.
- `rx_status` values: `none` | `pending` | `checked` | `approved_without` | `rejected`.
- Decline reasons: `unreadable` | `expired` | `mismatch` | `needed` | `other` (other requires a note ≤ 300).
- Audit events: `prescription.uploaded`, `prescription.checked`, `prescription.approved_without`, `prescription.rejected`.
- Copy: patient-facing text is plain English, sentence case. Pharmacy accept refusal text: "Record your prescription decision first".
- Commits end with the session's Co-Authored-By / Claude-Session lines; no model names.
- Tests: `npm test -w backend` (`node --test test/*.test.js`), env `PGLITE_DIR=memory://`, `RATE_LIMIT_DISABLED=1`, `DATA_ENCRYPTION_KEY` set as in existing HTTP tests (copy the setup block of `test/files.test.js`).

## Review Focus

1. A pharmacy guessing prescription/file ids — must get 404 for a prescription not attached to one of its orders (test in Task 1).
2. A patient attaching another patient's prescription id to an order — 400 "Prescription not found" (test in Task 3).
3. Deleting a prescription attached to an active order — refused; after the order completes, delete works and the pharmacy sees `rx.deleted: true` (tests in Tasks 1 and 3).
4. Match with a medicine no pharmacy stocks, or with quantity above stock — pharmacy listed with that line `available:false` / `short:true`, never crashes; empty list when nothing matches (test in Task 2).
5. Decision on an order without prescription medicines, `checked` with no file attached, or a second decision after one is recorded — 400 (tests in Task 3).

---

### Task 1: Prescriptions storage, upload/list/delete, file policy, privacy

**Files:**
- Modify: `backend/src/schema.js` (append)
- Create: `backend/src/modules/prescriptions/{prescriptions.repository.js,prescriptions.service.js,prescriptions.routes.js,index.js}`
- Modify: `backend/src/modules/audit/audit.subscribers.js` (AUDITED list), `backend/src/modules/privacy/privacy.service.js` (export + delete), `backend/src/routes/patient.js` (mount)
- Test: `backend/test/prescriptions.test.js`

**Interfaces:**
- Consumes: `files.store({kind, ownerType, ownerId, file}) → {id}`, `files repo.remove(id)`, `filePolicies.register(kind, rule)`, `privateUpload` (field `file`), `bus.emit`.
- Produces:
  - Table `prescriptions(id SERIAL, patient_id INT NOT NULL, file_id TEXT NOT NULL, mime TEXT, label TEXT, created_at TIMESTAMPTZ DEFAULT now(), deleted_at TIMESTAMPTZ)`; `orders` columns `prescription_id INT NULL`, `rx_status TEXT NOT NULL DEFAULT 'none'`, `rx_reason TEXT`, `rx_checked_at TIMESTAMPTZ`.
  - `prescriptions` service: `create(patientId, file, label?) → Rx`, `list(patientId) → Rx[]`, `get(patientId, id) → row|null`, `remove(patientId, id)`, `removeAllFor(patientId)`.
  - `Rx = { id, fileId, mime, label, createdAt }`.
  - Routes under `/api/patient/prescriptions`: `POST /` (multipart `file`, body `label`) → `201 { prescription: Rx }`; `GET /` → `{ prescriptions: Rx[] }`; `DELETE /:id` → `{ ok: true }`.

- [ ] **Step 1: Write failing tests** in `test/prescriptions.test.js` (HTTP, like `files.test.js`):
  - `upload a photo and a PDF, list newest first` — POST jpeg → 201 with `prescription.fileId`; POST `%PDF-` buffer → mime `application/pdf`; GET → 2 items, newest first.
  - `rejects other file types and the 21st prescription` — text file → 400; after 20 uploads → 400 /20/.
  - `owner can open the file; another patient and an unrelated pharmacy get 404` — `GET /api/files/:fileId`.
  - `delete removes it and its file` — DELETE → 200; list empty; owner GET file → 404.
  - `account deletion removes prescriptions; export lists them without file bytes` — export JSON has `prescriptions:[{label, createdAt}]` and no `fileId`.
  - `audit log records prescription.uploaded` — `audit_log` row with that action.
- [ ] **Step 2: Run** `npm test -w backend` — Expected: new tests FAIL (404 routes).
- [ ] **Step 3: Implement** schema, repository, service (reject non image/PDF by the stored mime from `files.store`; count limit 20), routes, `index.js` exporting `prescriptions` and registering the `prescription` file policy: pharmacy allowed iff `EXISTS (SELECT 1 FROM orders o JOIN prescriptions p ON p.id = o.prescription_id WHERE p.file_id = ? AND o.pharmacy_id = ?)`. Add the four audit actions to AUDITED. `deletePatient` calls `prescriptions.removeAllFor`; `exportPatient` adds `prescriptions`. Delete refusal for active orders is added in Task 3 (needs `orders.prescription_id`), but the column is created here.
- [ ] **Step 4: Run** `npm test -w backend` — Expected: all pass.
- [ ] **Step 5: Commit** `prescriptions: encrypted upload, list, delete, file policy`.

### Task 2: Compare pharmacies for a prescription

**Files:**
- Create: `backend/src/modules/prescriptions/match.js`
- Modify: `backend/src/modules/prescriptions/prescriptions.routes.js`
- Test: `backend/test/prescriptions.test.js`

**Interfaces:**
- Consumes: `VISIBLE` from `routes/public.js`, `distanceKm(lat1,lng1,lat2,lng2)` from `lib/http.js`.
- Produces: `matchPharmacies({ items:[{medicineId, quantity}], lat?, lng? }) → Match[]`;
  `Match = { pharmacy:{id,name,area,city,logoImageId,offersDelivery,deliveryFee}, distanceKm:number|null, hasAll:boolean, missing:number, total:number, lines:[{medicineId,name,strength,requiresPrescription,price:number|null,quantity,available:boolean,short:boolean}] }`.
  Route `POST /api/patient/prescriptions/match` → `{ results: Match[] }` (400 when items empty or > 30; quantities 1–100).

- [ ] **Step 1: Write failing test** `match ranks pharmacies with everything first, then distance` — seed 3 pharmacies: A has both medicines, B has one, C has both but farther; expect order `[A, C, B]`, `B.missing === 1`, B's missing line `available:false, price:null`; `total` sums only available lines (`price*quantity`). Second case: quantity above stock → `short:true`, counted missing. Third: unknown medicine id only → `results: []`.
- [ ] **Step 2: Run** — Expected FAIL.
- [ ] **Step 3: Implement** one SQL query over `inventory JOIN pharmacies p WHERE medicine_id = ANY(?) AND VISIBLE AND quantity > 0`, group in JS, rank per Global Constraints, slice 20.
- [ ] **Step 4: Run** — Expected PASS.
- [ ] **Step 5: Commit** `prescriptions: compare pharmacies`.

### Task 3: Orders carry prescriptions; pharmacy decision

**Files:**
- Modify: `backend/src/routes/patient.js` (POST /orders), `backend/src/routes/orders-common.js` (serialize), `backend/src/routes/pharmacy.js` (decision route + accept guard), `backend/src/modules/prescriptions/prescriptions.service.js` (delete guard)
- Test: `backend/test/prescriptions.test.js`

**Interfaces:**
- Consumes: Task 1 service `get(patientId, id)`.
- Produces:
  - `POST /patient/orders` body gains optional `prescriptionId:number`. Order row: `prescription_id`, `rx_status = 'pending'` iff any line's medicine `requires_prescription`, else `'none'`.
  - `serializeOrder(...).rx = { status, reason, checkedAt, fileId|null, mime|null, deleted:boolean }` (patient and pharmacy), items gain `requiresPrescription`.
  - `POST /pharmacy/orders/:id/prescription { decision, reason?, note? }` → `{ order }`.

- [ ] **Step 1: Write failing tests**:
  - `prescription medicines can be ordered without a prescription` — order Amoxicillin, no id → 201, `rx.status === 'pending'`, `rx.fileId === null`.
  - `OTC-only order has rx none and accepts as before`.
  - `attaching someone else's prescription is refused` → 400 /Prescription not found/.
  - `pharmacy can open an attached prescription after the order` — file GET → 200 for that pharmacy, 404 for another.
  - `accept is refused until a decision` → 400 "Record your prescription decision first"; after `checked` → accept 200.
  - `approved_without only when none attached; checked only when attached` → 400 otherwise.
  - `decline cancels with reason and notifies the patient` — `decision:'rejected', reason:'expired'` → order `cancelled`, `rx.reason === 'expired'`, patient notification type `prescription_rejected`; `other` without note → 400.
  - `second decision is refused` → 400; decision on rx `none` order → 400.
  - `delete is refused while attached to an active order; allowed after; pharmacy sees deleted` — 400 /active order/ then (order completed) 200 and `rx.deleted === true`, `rx.fileId === null`.
  - Audit rows for `prescription.checked` / `approved_without` / `rejected`.
- [ ] **Step 2: Run** — Expected FAIL.
- [ ] **Step 3: Implement.** Decision sets `rx_status`, `rx_reason` (reason code, plus note text stored in `order_events.note`), `rx_checked_at = now()`; rejected runs the existing cancel path (status `cancelled`, order_event "Prescription declined: <reason text>") and `notify('patient', id, 'prescription_rejected', 'Order <code> declined', <reason text>, {orderId})`; checked/approved notify `'prescription_checked'`. Emit audit events with `actorType:'pharmacy'`, `target: 'order:<id>'`. Reason texts: unreadable "The prescription can't be read", expired "The prescription has expired", mismatch "The prescription doesn't match the medicines ordered", needed "A prescription is needed for this medicine", other → the note.
- [ ] **Step 4: Run** — Expected PASS (whole suite).
- [ ] **Step 5: Commit** `orders: optional prescriptions and pharmacist decision`.

### Task 4: Reading a prescription with AI (paid plan only)

**Files:**
- Create: `backend/src/modules/prescriptions/reader.js`
- Modify: `prescriptions.routes.js`, `modules/prescriptions/index.js`
- Test: `backend/test/prescriptions.test.js`

**Interfaces:**
- Consumes: `getGemini()` exported from `lib/assistant.js` (export it; also export `GEMINI_MODEL`), `setGeminiClient` for tests, `config.aiNoTraining`.
- Produces: `createReader({ config, getAi, matchName }) → { available():boolean, read(buffer, mime) → [{medicineId,name,strength,quantity}] }`; route `POST /api/patient/prescriptions/:id/read` → `{ available:false }` or `{ available:true, items }`.

- [ ] **Step 1: Write failing tests**: `read is unavailable on the free plan` (aiNoTraining false → `{available:false}`, fake client never called); `read maps AI output to catalogue medicines` (aiNoTraining true, fake `models.generateContent` returning `{ text: '[{"name":"amoxicillin","strength":"500mg","quantity":21}]' }` → item with Amoxicillin's id, quantity 21; unknown names dropped; garbage text → `items: []`).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement**: send `inlineData {mimeType, data: base64}` + instruction "List each medicine on this prescription as JSON [{name, strength, quantity}]. Only JSON." with `responseMimeType: 'application/json'`; match names case-insensitively against `medicines.name` (prefer same strength); clamp quantity 1–100 (default 1). Reader decrypts via `files.open({ id, user, ip })`.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `prescriptions: AI reading on the paid plan only`.

### Task 5: Patient app

**Files:**
- Modify: `mobile/lib/api.ts` (upload field name param; `Rx`, `Match`, order `rx` types), `mobile/lib/session.tsx` (cart `prescriptionId`), `mobile/app/checkout.tsx`, `mobile/app/order/[id].tsx`, `mobile/app/(tabs)/index.tsx`, `mobile/app/(tabs)/search.tsx`, `mobile/app/(tabs)/profile.tsx`
- Create: `mobile/components/PrivateImage.tsx`, `mobile/app/prescription/new.tsx`, `mobile/app/prescription/[id].tsx` (list builder + results), `mobile/app/prescriptions.tsx` (My prescriptions)
- Add dependency: `expo-document-picker` (via `npx expo install`)

**Interfaces:**
- Consumes: Tasks 1–4 routes.
- Produces: `api.upload(path, asset, field = 'image')`; `PrivateImage({ fileId, style })` (native: `Image` with `headers: {Authorization}`; web: fetch → blob URL, revoked on unmount); cart gains `prescriptionId?: number`; new helper `startOrderFromMatch(match, items, prescriptionId)` in session (replaces cart with the matched pharmacy's available lines).

- [ ] **Step 1:** Build screens per spec §Mobile: entry button "Order with a prescription" on Home and Search; `new` (Take photo / Choose photo / Choose PDF → upload with field `file` → go to `[id]`); `[id]` shows the file, AI suggestions when `available`, medicine search + quantity rows, "Find pharmacies" → results cards (name, distance, total, "Has everything" or "Missing: …", delivery) → "Order from here" → checkout. Checkout: optional "Attach your prescription" card only when a cart line `requiresPrescription` (pick saved / upload new / remove), sends `prescriptionId`. Order screen: status line "Waiting for the pharmacist", "Prescription checked", "Approved by the pharmacist", or "Declined: <reason>". Profile menu "My prescriptions" → list (thumbnail or PDF icon, date, label, Use again, Delete with confirm).
- [ ] **Step 2: Verify** `cd mobile && npx tsc --noEmit` — Expected: no output.
- [ ] **Step 3: Verify in browser** (Expo web + local API, Playwright, light and dark): upload a photo → add Amoxicillin + Paracetamol → results ranked → order → checkout shows attached prescription → order placed showing "Waiting for the pharmacist"; also order Amoxicillin from a pharmacy page without attaching → succeeds. No page errors.
- [ ] **Step 4: Commit** `mobile: order with a prescription`.

### Task 6: Pharmacy portal

**Files:**
- Modify: `pharmacy-web/src/pages/Orders.tsx`, `pharmacy-web/src/api.ts` (order `rx` type), `web-shared/src/api.ts` (`getBlob(path)` on `createApi`)
- Create: `pharmacy-web/src/components/PrescriptionPanel.tsx`

**Interfaces:**
- Consumes: Task 3 order `rx`, decision route, `GET /api/files/:id`.
- Produces: `createApi(...).getBlob(path) → Promise<Blob>` (sends token; throws ApiError on non-2xx).

- [ ] **Step 1:** Orders list badge "Prescription" (or "Prescription · no note") when `rx.status === 'pending'`. In `OrderDrawer`, `PrescriptionPanel`: image inline via blob URL, PDF "Open prescription" (blob URL in new tab), "No prescription attached", or "Prescription deleted by the patient"; buttons "Prescription checked" / "Approve without prescription" and "Decline" (reason select + note when other). Accept button disabled with hint while `rx.status === 'pending'`. Status shown after a decision.
- [ ] **Step 2: Verify** `npm run build -w pharmacy-web` and `npm run typecheck` — Expected: success.
- [ ] **Step 3: Verify in browser**: the order from Task 5 shows the image; Accept disabled → "Prescription checked" → Accept works; a no-note order → "Approve without prescription"; Decline with "Expired" cancels it and the patient app shows "Declined: The prescription has expired".
- [ ] **Step 4: Commit** `pharmacy portal: prescription viewer and decision`.

### Task 7: Docs and policy text

**Files:** `docs/ARCHITECTURE.md` (prescriptions module), `README.md` (feature line), `site/privacy.html` (prescriptions: who sees them, deletion, AI only on paid plan — check existing wording and add only what's missing).

- [ ] **Step 1:** Update the three files.
- [ ] **Step 2: Verify** `npm test -w backend` — all pass.
- [ ] **Step 3: Commit** `docs: prescriptions`.
