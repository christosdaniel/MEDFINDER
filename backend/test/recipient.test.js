// Orders for someone else (recipient name + phone) and the pharmacy's delivery-area check.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
delete process.env.PAYSTACK_SECRET_KEY;
process.env.PHOTO_LOOKUP = 'off';
process.env.RATE_LIMIT_DISABLED = '1';
process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { createApp } = await import('../src/app.js');
const { db, dbReady, closeDb } = await import('../src/db.js');
const { identity } = await import('../src/modules/identity/index.js');
const { hashPassword } = await import('../src/modules/identity/passwords.js');

let base, server, n = 0;
const S = {};
const token = async (type, id) => (await identity.sessions.start({ accountType: type, accountId: id })).token;
const call = async (method, path, { token: t, body } = {}) => {
  const r = await fetch(base + path, { method, headers: { ...(t ? { Authorization: `Bearer ${t}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const mkPatient = async () => { n++; return (await db.get(`INSERT INTO patients (first_name, last_name, phone, email, password_hash, email_verified) VALUES ('Kofi','Boateng',?, ?, ?, 1) RETURNING id`,
  `+23320900${String(n).padStart(4, '0')}`, `kofi${n}@x.gh`, await hashPassword('Kenkey2024'))).id; };
const mkPharmacy = async (name, radius) => {
  const id = (await db.get(`INSERT INTO pharmacies (name, owner_name, email, phone, password_hash, license_number, address, area, city, lat, lng, approval_status, subscription_status, email_verified, offers_delivery, delivery_fee, delivery_radius_km)
    VALUES (?, 'O', ?, ?, 'x', ?, 'addr', 'Osu', 'Accra', 5.556, -0.1969, 'approved', 'active', 1, 1, 10, ?) RETURNING id`, name, `${name.replace(/\W/g, '')}@x.gh`, `+2332443${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}`, `PC/${name}`, radius)).id;
  await db.run('INSERT INTO inventory (pharmacy_id, medicine_id, price, quantity) VALUES (?, ?, 5, 500)', id, S.med);
  return id;
};
const KUMASI = { deliveryLat: 6.6885, deliveryLng: -1.6244 };
const NEAR = { deliveryLat: 5.570, deliveryLng: -0.1900 }; // about 1.7 km
const order = (ph, extra = {}) => call('POST', '/patient/orders', { token: S.t, body: { pharmacyId: ph, method: 'delivery', deliveryAddress: '12 Oxford Street, Osu', paymentMethod: 'cash', items: [{ medicineId: S.med, quantity: 1 }], ...extra } });

before(async () => {
  await dbReady;
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  S.med = (await db.get(`INSERT INTO medicines (name, strength, form, requires_prescription) VALUES ('Paracetamol R', '500mg', 'Tablets', 0) RETURNING id`)).id;
  S.adom = await mkPharmacy('Adom Pharmacy', 8);
  S.free = await mkPharmacy('Zero Radius Pharmacy', 0);
  S.patient = await mkPatient(); S.t = await token('patient', S.patient);
  S.tPh = await token('pharmacy', S.adom);
});
after(async () => { server.close(); await closeDb(); });

test('an order for someone else stores and shows the recipient', async () => {
  const r = await order(S.adom, { ...NEAR, recipientName: 'Ama Mensah', recipientPhone: '024 123 4567' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(r.body.order.recipient, { name: 'Ama Mensah', phone: '+233241234567' });
  const mine = await call('GET', `/patient/orders/${r.body.order.id}`, { token: S.t });
  assert.deepEqual(mine.body.order.recipient, { name: 'Ama Mensah', phone: '+233241234567' });
  const ph = await call('GET', `/pharmacy/orders/${r.body.order.id}`, { token: S.tPh });
  assert.deepEqual(ph.body.order.recipient, { name: 'Ama Mensah', phone: '+233241234567' });
  S.recipientOrder = r.body.order.id;
});

test('an order for me has no recipient', async () => {
  const r = await order(S.adom, NEAR);
  assert.equal(r.status, 201);
  assert.equal(r.body.order.recipient, null);
});

test('recipient needs both name and a valid phone', async () => {
  const nameOnly = await order(S.adom, { ...NEAR, recipientName: 'Ama Mensah' });
  assert.equal(nameOnly.status, 400);
  assert.equal(nameOnly.body.error, 'Enter their name and phone number');
  const badPhone = await order(S.adom, { ...NEAR, recipientName: 'Ama Mensah', recipientPhone: '12345' });
  assert.equal(badPhone.status, 400);
  assert.equal(badPhone.body.error, 'Enter a valid Ghana phone number for them');
  const shortName = await order(S.adom, { ...NEAR, recipientName: 'A', recipientPhone: '0241234567' });
  assert.equal(shortName.status, 400);
});

test('a delivery outside the radius is refused', async () => {
  const r = await order(S.adom, KUMASI);
  assert.equal(r.status, 400);
  assert.match(r.body.error, /^Adom Pharmacy doesn't deliver that far \(\d+ km away, it delivers up to 8 km\)\. Choose pickup or another pharmacy\.$/);
});

test('a delivery inside the radius, or with no pin, is accepted', async () => {
  assert.equal((await order(S.adom, NEAR)).status, 201);
  assert.equal((await order(S.adom)).status, 201);
});

test('a pharmacy with no radius delivers anywhere', async () => {
  assert.equal((await order(S.free, KUMASI)).status, 201);
});

test('pickup ignores the radius', async () => {
  const r = await order(S.adom, { ...KUMASI, method: 'pickup', deliveryAddress: undefined });
  assert.equal(r.status, 201, JSON.stringify(r.body));
});

test('pharmacy summary shows the delivery radius', async () => {
  const r = await call('GET', `/pharmacies/${S.adom}`);
  assert.equal(r.body.pharmacy.deliveryRadiusKm, 8);
});

test('deleting the account clears recipient details', async () => {
  await db.run(`UPDATE orders SET status = 'completed' WHERE patient_id = ?`, S.patient);
  const r = await call('DELETE', '/patient/me', { token: S.t, body: { password: 'Kenkey2024' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const row = await db.get('SELECT recipient_name, recipient_phone FROM orders WHERE id = ?', S.recipientOrder);
  assert.equal(row.recipient_name, null);
  assert.equal(row.recipient_phone, null);
});
