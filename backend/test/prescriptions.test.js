// Phase 2: order with a prescription.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import sharp from 'sharp';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
process.env.PHOTO_LOOKUP = 'off';
process.env.RATE_LIMIT_DISABLED = '1';
process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { createApp } = await import('../src/app.js');
const { db, dbReady, closeDb } = await import('../src/db.js');
const { identity } = await import('../src/modules/identity/index.js');
const { hashPassword } = await import('../src/modules/identity/passwords.js');

export let base;
let server;
const S = {};
const token = async (type, id) => (await identity.sessions.start({ accountType: type, accountId: id })).token;
const mkPatient = async (phone) => (await db.get(`INSERT INTO patients (first_name, last_name, phone, email, password_hash, email_verified) VALUES ('P','Q',?, ?, ?, 1) RETURNING id`, phone, `${phone.slice(-6)}@x.gh`, await hashPassword('Sunrise2024x'))).id;
const mkPharmacy = async (name, lat, lng) => (await db.get(`INSERT INTO pharmacies (name, owner_name, email, phone, password_hash, license_number, address, area, city, lat, lng, approval_status, subscription_status, email_verified)
  VALUES (?, 'O', ?, ?, 'x', ?, 'addr', 'Area', 'Accra', ?, ?, 'approved', 'active', 1) RETURNING id`, name, `${name.replace(/\W/g, '')}@x.gh`, `+2332440${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}`, `PC/${name}`, lat, lng)).id;
const mkMed = async (name, rx) => (await db.get(`INSERT INTO medicines (name, strength, form, requires_prescription) VALUES (?, '500mg', 'Tablets', ?) RETURNING id`, name, rx ? 1 : 0)).id;
const stock = (ph, med, price, qty) => db.run('INSERT INTO inventory (pharmacy_id, medicine_id, price, quantity) VALUES (?, ?, ?, ?)', ph, med, price, qty);

before(async () => {
  await dbReady;
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  S.p1 = await mkPatient('+233209000001'); S.p2 = await mkPatient('+233209000002');
  S.t1 = await token('patient', S.p1); S.t2 = await token('patient', S.p2);
  S.amox = await mkMed('Amoxicillin', true); S.para = await mkMed('Paracetamol', false); S.cipro = await mkMed('Ciprofloxacin', true);
  S.phA = await mkPharmacy('Alpha Pharmacy', 5.60, -0.18); S.phB = await mkPharmacy('Beta Pharmacy', 5.601, -0.181); S.phC = await mkPharmacy('Gamma Pharmacy', 5.70, -0.30);
  await stock(S.phA, S.amox, 10, 50); await stock(S.phA, S.para, 2, 50);
  await stock(S.phB, S.para, 1.5, 50);
  await stock(S.phC, S.amox, 9, 50); await stock(S.phC, S.para, 2.5, 5);
  S.tA = await token('pharmacy', S.phA); S.tB = await token('pharmacy', S.phB);
});
after(async () => { server.close(); await closeDb(); });

export const call = async (method, path, { token: t, body, form } = {}) => {
  const headers = {};
  if (t) headers.Authorization = `Bearer ${t}`;
  if (body) headers['Content-Type'] = 'application/json';
  const r = await fetch(base + path, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, body: ct.includes('json') ? await r.json() : await r.arrayBuffer() };
};
const jpeg = () => sharp({ create: { width: 30, height: 20, channels: 3, background: '#3366ff' } }).jpeg().toBuffer();
const pdf = () => Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const uploadRx = async (t, buf, name = 'rx.jpg', type = 'image/jpeg', label) => {
  const form = new FormData();
  form.append('file', new Blob([buf], { type }), name);
  if (label) form.append('label', label);
  return call('POST', '/patient/prescriptions', { token: t, form });
};

test('upload a photo and a PDF, list newest first', async () => {
  const a = await uploadRx(S.t1, await jpeg(), 'rx.jpg', 'image/jpeg', 'Dr Mensah');
  assert.equal(a.status, 201, JSON.stringify(a.body));
  assert.match(a.body.prescription.fileId, /^[0-9a-f-]{36}$/);
  assert.equal(a.body.prescription.label, 'Dr Mensah');
  const b = await uploadRx(S.t1, pdf(), 'rx.pdf', 'application/pdf');
  assert.equal(b.status, 201);
  assert.equal(b.body.prescription.mime, 'application/pdf');
  const list = await call('GET', '/patient/prescriptions', { token: S.t1 });
  assert.deepEqual(list.body.prescriptions.map((p) => p.id), [b.body.prescription.id, a.body.prescription.id]);
  S.rxA = a.body.prescription;
});

test('rejects other file types and the 21st prescription', async () => {
  const txt = await uploadRx(S.t2, Buffer.from('hello there, not a file'), 'a.txt', 'text/plain');
  assert.equal(txt.status, 400);
  for (let i = 0; i < 20; i++) assert.equal((await uploadRx(S.t2, pdf(), 'rx.pdf', 'application/pdf')).status, 201);
  const extra = await uploadRx(S.t2, pdf(), 'rx.pdf', 'application/pdf');
  assert.equal(extra.status, 400);
  assert.match(extra.body.error, /20/);
  for (const p of (await call('GET', '/patient/prescriptions', { token: S.t2 })).body.prescriptions) await call('DELETE', `/patient/prescriptions/${p.id}`, { token: S.t2 });
});

test('owner can open the file; another patient and an unrelated pharmacy get 404', async () => {
  assert.equal((await call('GET', `/files/${S.rxA.fileId}`, { token: S.t1 })).status, 200);
  assert.equal((await call('GET', `/files/${S.rxA.fileId}`, { token: S.t2 })).status, 404);
  assert.equal((await call('GET', `/files/${S.rxA.fileId}`, { token: S.tB })).status, 404);
});

test('delete removes it and its file', async () => {
  const r = await uploadRx(S.t1, await jpeg());
  assert.equal((await call('DELETE', `/patient/prescriptions/${r.body.prescription.id}`, { token: S.t1 })).status, 200);
  const list = await call('GET', '/patient/prescriptions', { token: S.t1 });
  assert.ok(!list.body.prescriptions.some((p) => p.id === r.body.prescription.id));
  assert.equal((await call('GET', `/files/${r.body.prescription.fileId}`, { token: S.t1 })).status, 404);
  assert.equal((await call('DELETE', `/patient/prescriptions/${S.rxA.id}`, { token: S.t2 })).status, 404, "can't delete someone else's");
});

test('audit log records prescription.uploaded', async () => {
  const row = await db.get(`SELECT * FROM audit_log WHERE action = 'prescription.uploaded' AND actor_id = ?`, S.p1);
  assert.ok(row);
});

test('account deletion removes prescriptions; export lists them without file bytes', async () => {
  const p = await mkPatient('+233209000099');
  const t = await token('patient', p);
  const r = await uploadRx(t, await jpeg(), 'rx.jpg', 'image/jpeg', 'Clinic');
  const exp = await call('GET', '/patient/privacy/export', { token: t });
  const json = exp.body instanceof ArrayBuffer ? JSON.parse(Buffer.from(exp.body).toString()) : exp.body;
  assert.deepEqual(json.prescriptions.map((x) => x.label), ['Clinic']);
  assert.ok(!JSON.stringify(json.prescriptions).includes(r.body.prescription.fileId));
  const del = await call('DELETE', '/patient/me', { token: t, body: { password: 'Sunrise2024x' } });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM prescriptions WHERE patient_id = ? AND deleted_at IS NULL', p)).n), 0);
  assert.ok((await db.get('SELECT deleted_at FROM private_files WHERE id = ?', r.body.prescription.fileId)).deleted_at);
});

test('match ranks pharmacies with everything first, then distance', async () => {
  const r = await call('POST', '/patient/prescriptions/match', { token: S.t1, body: { items: [{ medicineId: S.amox, quantity: 2 }, { medicineId: S.para, quantity: 3 }], lat: 5.60, lng: -0.18 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.results.map((x) => x.pharmacy.id), [S.phA, S.phC, S.phB]);
  const [a, , b] = r.body.results;
  assert.equal(a.hasAll, true); assert.equal(a.missing, 0); assert.equal(a.total, 2 * 10 + 3 * 2);
  assert.equal(b.hasAll, false); assert.equal(b.missing, 1);
  const bAmox = b.lines.find((l) => l.medicineId === S.amox);
  assert.equal(bAmox.available, false); assert.equal(bAmox.price, null);
  assert.equal(bAmox.requiresPrescription, true);
  assert.equal(b.total, 3 * 1.5);
  assert.ok(a.distanceKm < r.body.results[1].distanceKm);
});

test('match: more than in stock counts as short; unknown medicine gives no results', async () => {
  const r = await call('POST', '/patient/prescriptions/match', { token: S.t1, body: { items: [{ medicineId: S.para, quantity: 10 }] } });
  const c = r.body.results.find((x) => x.pharmacy.id === S.phC);
  assert.equal(c.lines[0].short, true); assert.equal(c.lines[0].available, false); assert.equal(c.hasAll, false);
  assert.equal(r.body.results.at(-1).pharmacy.id, S.phC, 'short pharmacy ranks after full ones');
  const none = await call('POST', '/patient/prescriptions/match', { token: S.t1, body: { items: [{ medicineId: 999999, quantity: 1 }] } });
  assert.deepEqual(none.body.results, []);
  assert.equal((await call('POST', '/patient/prescriptions/match', { token: S.t1, body: { items: [] } })).status, 400);
  assert.equal((await call('POST', '/patient/prescriptions/match', { token: S.t1, body: { items: [{ medicineId: S.para, quantity: 0 }] } })).status, 400);
});

// ---------- Task 3: orders carry prescriptions; pharmacist decision ----------
const order = (t, pharmacyId, items, extra = {}) => call('POST', '/patient/orders', { token: t, body: { pharmacyId, method: 'pickup', items, ...extra } });
const decide = (t, id, body) => call('POST', `/pharmacy/orders/${id}/prescription`, { token: t, body });
const setStatus = (t, id, status) => call('POST', `/pharmacy/orders/${id}/status`, { token: t, body: { status } });

test('prescription medicines can be ordered without a prescription', async () => {
  const r = await order(S.t1, S.phA, [{ medicineId: S.amox, quantity: 1 }]);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.order.rx.status, 'pending');
  assert.equal(r.body.order.rx.fileId, null);
  assert.equal(r.body.order.items[0].requiresPrescription, true);
  S.noNote = r.body.order.id;
});

test('OTC-only order has rx none and accepts as before', async () => {
  const r = await order(S.t1, S.phA, [{ medicineId: S.para, quantity: 1 }]);
  assert.equal(r.body.order.rx.status, 'none');
  assert.equal((await setStatus(S.tA, r.body.order.id, 'accepted')).status, 200);
  assert.equal((await decide(S.tA, r.body.order.id, { decision: 'approved_without' })).status, 400, 'no decision on rx none');
});

test("attaching someone else's prescription is refused", async () => {
  const r = await order(S.t2, S.phA, [{ medicineId: S.amox, quantity: 1 }], { prescriptionId: S.rxA.id });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Prescription not found/);
});

test('pharmacy can open an attached prescription after the order', async () => {
  const r = await order(S.t1, S.phA, [{ medicineId: S.amox, quantity: 1 }], { prescriptionId: S.rxA.id });
  assert.equal(r.status, 201);
  assert.equal(r.body.order.rx.fileId, S.rxA.fileId);
  S.withNote = r.body.order.id;
  assert.equal((await call('GET', `/files/${S.rxA.fileId}`, { token: S.tA })).status, 200);
  assert.equal((await call('GET', `/files/${S.rxA.fileId}`, { token: S.tB })).status, 404);
  const seen = await call('GET', `/pharmacy/orders/${S.withNote}`, { token: S.tA });
  assert.equal(seen.body.order.rx.status, 'pending');
});

test('accept is refused until a decision; checked only when attached, approved_without only when not', async () => {
  const blocked = await setStatus(S.tA, S.withNote, 'accepted');
  assert.equal(blocked.status, 400);
  assert.equal(blocked.body.error, 'Record your prescription decision first');
  assert.equal((await decide(S.tA, S.withNote, { decision: 'approved_without' })).status, 400);
  assert.equal((await decide(S.tA, S.noNote, { decision: 'checked' })).status, 400);
  assert.equal((await decide(S.tB, S.withNote, { decision: 'checked' })).status, 404, 'other pharmacy');
  const ok = await decide(S.tA, S.withNote, { decision: 'checked' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.order.rx.status, 'checked');
  assert.ok(ok.body.order.rx.checkedAt);
  assert.equal((await setStatus(S.tA, S.withNote, 'accepted')).status, 200);
  const nn = await decide(S.tA, S.noNote, { decision: 'approved_without' });
  assert.equal(nn.body.order.rx.status, 'approved_without');
  assert.equal((await decide(S.tA, S.noNote, { decision: 'rejected', reason: 'needed' })).status, 400, 'second decision refused');
  const n = await db.get(`SELECT * FROM notifications WHERE recipient_type = 'patient' AND recipient_id = ? AND type = 'prescription_checked'`, S.p1);
  assert.ok(n);
});

test('decline cancels with reason and notifies the patient', async () => {
  const r = await order(S.t1, S.phA, [{ medicineId: S.amox, quantity: 1 }]);
  assert.equal((await decide(S.tA, r.body.order.id, { decision: 'rejected', reason: 'other' })).status, 400, 'other needs a note');
  assert.equal((await decide(S.tA, r.body.order.id, { decision: 'rejected', reason: 'made-up' })).status, 400);
  const d = await decide(S.tA, r.body.order.id, { decision: 'rejected', reason: 'expired' });
  assert.equal(d.status, 200);
  assert.equal(d.body.order.status, 'cancelled');
  assert.equal(d.body.order.rx.status, 'rejected');
  assert.equal(d.body.order.rx.reason, 'expired');
  assert.equal(d.body.order.rx.reasonText, 'The prescription has expired');
  const n = await db.get(`SELECT * FROM notifications WHERE recipient_type = 'patient' AND recipient_id = ? AND type = 'prescription_rejected' ORDER BY id DESC`, S.p1);
  assert.match(n.body, /expired/);
  for (const a of ['prescription.checked', 'prescription.approved_without', 'prescription.rejected']) {
    assert.ok(await db.get('SELECT 1 FROM audit_log WHERE action = ? AND actor_type = ?', a, 'pharmacy'), a);
  }
});

test('delete is refused while attached to an active order; allowed after; pharmacy sees deleted', async () => {
  const busy = await call('DELETE', `/patient/prescriptions/${S.rxA.id}`, { token: S.t1 });
  assert.equal(busy.status, 400);
  assert.match(busy.body.error, /active order/);
  await db.run(`UPDATE orders SET status = 'completed' WHERE prescription_id = ?`, S.rxA.id);
  assert.equal((await call('DELETE', `/patient/prescriptions/${S.rxA.id}`, { token: S.t1 })).status, 200);
  const seen = await call('GET', `/pharmacy/orders/${S.withNote}`, { token: S.tA });
  assert.equal(seen.body.order.rx.deleted, true);
  assert.equal(seen.body.order.rx.fileId, null);
  assert.equal((await call('GET', `/files/${S.rxA.fileId}`, { token: S.tA })).status, 404);
});

// ---------- Task 4: AI reading (paid plan only) ----------
test('read is unavailable on the free plan', async () => {
  const { setGeminiClient } = await import('../src/lib/assistant.js');
  const { config } = await import('../src/config.js');
  let called = false;
  setGeminiClient({ models: { generateContent: async () => { called = true; return { text: '[]' }; } } });
  config.aiNoTraining = false;
  const r = await uploadRx(S.t1, await jpeg());
  const read = await call('POST', `/patient/prescriptions/${r.body.prescription.id}/read`, { token: S.t1 });
  assert.equal(read.status, 200);
  assert.deepEqual(read.body, { available: false });
  assert.equal(called, false);
  S.rxRead = r.body.prescription.id;
});

test('read maps AI output to catalogue medicines', async () => {
  const { setGeminiClient } = await import('../src/lib/assistant.js');
  const { config } = await import('../src/config.js');
  config.aiNoTraining = true;
  let sent;
  setGeminiClient({ models: { generateContent: async (req) => { sent = req; return { text: '[{"name":"amoxicillin","strength":"500mg","quantity":21},{"name":"Unknownium","quantity":2}]' }; } } });
  const read = await call('POST', `/patient/prescriptions/${S.rxRead}/read`, { token: S.t1 });
  assert.equal(read.body.available, true);
  assert.deepEqual(read.body.items.map((i) => [i.medicineId, i.quantity]), [[S.amox, 21]]);
  assert.equal(JSON.stringify(sent).includes('image/jpeg'), true, 'photo sent inline');
  setGeminiClient({ models: { generateContent: async () => ({ text: 'sorry, no' }) } });
  assert.deepEqual((await call('POST', `/patient/prescriptions/${S.rxRead}/read`, { token: S.t1 })).body, { available: true, items: [] });
  assert.equal((await call('POST', `/patient/prescriptions/${S.rxRead}/read`, { token: S.t2 })).status, 404, "someone else's");
  config.aiNoTraining = false;
});

test('an order closed without a prescription decision no longer reports one as pending', async () => {
  const r = await order(S.t1, S.phA, [{ medicineId: S.amox, quantity: 1 }]);
  assert.equal(r.body.order.rx.status, 'pending');
  assert.equal((await setStatus(S.tA, r.body.order.id, 'rejected')).status, 200);
  const seen = await call('GET', `/patient/orders/${r.body.order.id}`, { token: S.t1 });
  assert.equal(seen.body.order.rx.status, 'none');
  const r2 = await order(S.t1, S.phA, [{ medicineId: S.amox, quantity: 1 }]);
  await call('POST', `/patient/orders/${r2.body.order.id}/cancel`, { token: S.t1 });
  assert.equal((await call('GET', `/pharmacy/orders/${r2.body.order.id}`, { token: S.tA })).body.order.rx.status, 'none');
});
