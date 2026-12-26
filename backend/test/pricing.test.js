// Discounts on stock items: one price rule (priceFor) used everywhere.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
process.env.PHOTO_LOOKUP = 'off';
process.env.RATE_LIMIT_DISABLED = '1';
process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { createApp } = await import('../src/app.js');
const { db, dbReady, closeDb } = await import('../src/db.js');
const { identity } = await import('../src/modules/identity/index.js');
const { priceFor, todayUtc } = await import('../src/modules/pricing/index.js');

let base, server;
export const S = {};
const token = async (type, id) => (await identity.sessions.start({ accountType: type, accountId: id })).token;
const call = async (method, path, body, tok) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const item = (price, kind, value, who = 'everyone', endsOn = null) => ({ price, discount_kind: kind, discount_value: value, discount_for: who, discount_ends_on: endsOn });

before(async () => {
  await dbReady;
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  S.ph = (await db.get(`INSERT INTO pharmacies (name, owner_name, email, phone, password_hash, license_number, address, area, city, lat, lng, approval_status, subscription_status, email_verified)
    VALUES ('Price Pharmacy', 'O', 'price@x.gh', '+233244000111', 'x', 'PC/P1', 'addr', 'Osu', 'Accra', 5.56, -0.18, 'approved', 'active', 1) RETURNING id`)).id;
  S.med = (await db.get(`INSERT INTO medicines (name, strength, form) VALUES ('Paracetamol', '500mg', 'Tablets') RETURNING id`)).id;
  S.inv = (await db.get('INSERT INTO inventory (pharmacy_id, medicine_id, price, quantity) VALUES (?, ?, 24, 50) RETURNING id', S.ph, S.med)).id;
  S.t = await token('pharmacy', S.ph);
});
after(async () => { server.close(); await closeDb(); });

test('percent sale applies to everyone', () => {
  const r = priceFor(item(24, 'percent', 10), { insured: false });
  assert.equal(r.price, 21.6); assert.equal(r.was, 24); assert.equal(r.tag, 'sale');
});

test('insured discount needs insured', () => {
  const it = item(24, 'percent', 10, 'insured');
  const no = priceFor(it, { insured: false });
  assert.deepEqual([no.price, no.was, no.tag, no.insuredPrice], [24, null, null, 21.6]);
  const yes = priceFor(it, { insured: true });
  assert.deepEqual([yes.price, yes.was, yes.tag, yes.insuredPrice], [21.6, 24, 'insured', null]);
});

test('new price above normal price stops applying', () => {
  const r = priceFor(item(18, 'price', 20), { insured: false });
  assert.equal(r.price, 18); assert.equal(r.tag, null); assert.equal(r.discount.active, false);
});

test('ends today still applies, tomorrow not', () => {
  const today = todayUtc();
  const it = item(24, 'percent', 10, 'everyone', today);
  assert.equal(priceFor(it, { insured: false }).price, 21.6);
  assert.equal(priceFor(it, { insured: false, today: addDays(today, 1) }).price, 24);
});

test('rounds to pesewas', () => {
  assert.equal(priceFor(item(9.99, 'percent', 33), { insured: false }).price, 6.69);
});

test('no discount: normal price', () => {
  const r = priceFor({ price: 5 }, { insured: true });
  assert.deepEqual([r.price, r.was, r.tag, r.insuredPrice, r.discount], [5, null, null, null, null]);
});

test('PATCH discount validates', async () => {
  const p = `/pharmacy/inventory/${S.inv}`;
  let r = await call('PATCH', p, { discount: { kind: 'percent', value: 95, for: 'everyone' } }, S.t);
  assert.equal(r.status, 400); assert.equal(r.body.error, 'Percent off must be between 1 and 90');
  r = await call('PATCH', p, { discount: { kind: 'price', value: 30, for: 'everyone' } }, S.t);
  assert.equal(r.status, 400); assert.equal(r.body.error, 'The new price must be lower than GH₵ 24.00');
  r = await call('PATCH', p, { discount: { kind: 'percent', value: 10, for: 'everyone', endsOn: addDays(todayUtc(), -1) } }, S.t);
  assert.equal(r.status, 400); assert.equal(r.body.error, 'The end date has passed');
  r = await call('PATCH', p, { discount: { kind: 'percent', value: 10, for: 'someone' } }, S.t);
  assert.equal(r.status, 400); assert.equal(r.body.error, 'Choose who gets the discount');
  r = await call('PATCH', p, { discount: { kind: 'percent', value: 10, for: 'insured' } }, S.t);
  assert.equal(r.status, 200); assert.equal(r.body.item.discount.active, true); assert.equal(r.body.item.discountedPrice, 21.6);
  assert.equal(r.body.item.discount.for, 'insured');
  r = await call('PATCH', p, { quantity: 40 }, S.t);
  assert.equal(r.body.item.discount.kind, 'percent', 'other edits keep the discount');
  r = await call('PATCH', p, { discount: null }, S.t);
  assert.equal(r.status, 200); assert.equal(r.body.item.discount, null); assert.equal(r.body.item.discountedPrice, null);
});

// ---------- Task 3: the right price everywhere ----------
const T3 = {};
const order = (extra = {}) => call('POST', '/patient/orders', { pharmacyId: S.ph, method: 'pickup', paymentMethod: 'cash', items: [{ medicineId: T3.insMed, quantity: 2 }], ...extra }, T3.tp);
test('set up a sale, an insured price and a verified patient', async () => {
  T3.saleMed = (await db.get(`INSERT INTO medicines (name, strength, form) VALUES ('Zincovit', '20mg', 'Tablets') RETURNING id`)).id;
  T3.insMed = (await db.get(`INSERT INTO medicines (name, strength, form) VALUES ('Zentel', '400mg', 'Tablets') RETURNING id`)).id;
  await db.run(`INSERT INTO inventory (pharmacy_id, medicine_id, price, quantity, discount_kind, discount_value, discount_for) VALUES (?, ?, 24, 50, 'percent', 10, 'everyone')`, S.ph, T3.saleMed);
  await db.run(`INSERT INTO inventory (pharmacy_id, medicine_id, price, quantity, discount_kind, discount_value, discount_for) VALUES (?, ?, 24, 50, 'percent', 10, 'insured')`, S.ph, T3.insMed);
  T3.pid = (await db.get(`INSERT INTO patients (first_name, last_name, phone, email, password_hash, email_verified) VALUES ('Kofi','Mensah','+233209300001','kofi3@x.gh','x',1) RETURNING id`)).id;
  await db.run(`INSERT INTO insurance_cards (patient_id, insurer, member_no_enc, expires_on, front_file_id, status) VALUES (?, 'NHIS', 'x', ?, 'f', 'verified')`, T3.pid, addDays(todayUtc(), 30));
  T3.tp = await token('patient', T3.pid);
});

test('public lines show sale and insured hint', async () => {
  const stock = (await call('GET', `/pharmacies/${S.ph}`)).body.stock;
  const sale = stock.find((s) => s.medicine.id === T3.saleMed); const ins = stock.find((s) => s.medicine.id === T3.insMed);
  assert.deepEqual([sale.price, sale.was, sale.tag], [21.6, 24, 'sale']);
  assert.deepEqual([ins.price, ins.was, ins.tag, ins.insuredPrice], [24, null, null, 21.6]);
  const home = (await call('GET', '/home?lat=5.56&lng=-0.18')).body;
  const offer = home.offers.find((o) => o.medicine.id === T3.saleMed);
  assert.deepEqual([offer.price, offer.was, offer.tag], [21.6, 24, 'sale']);
});

test('insured patient sees insured price', async () => {
  const stock = (await call('GET', `/pharmacies/${S.ph}`, null, T3.tp)).body.stock;
  const ins = stock.find((s) => s.medicine.id === T3.insMed);
  assert.deepEqual([ins.price, ins.was, ins.tag, ins.insuredPrice], [21.6, 24, 'insured', null]);
  // A second pharmacy at 22: insured patient's price (21.6) is cheaper, anyone else's (24) isn't.
  const ph2 = (await db.get(`INSERT INTO pharmacies (name, owner_name, email, phone, password_hash, license_number, address, area, city, lat, lng, approval_status, subscription_status, email_verified)
    VALUES ('Second Pharmacy', 'O', 'second@x.gh', '+233244000333', 'x', 'PC/P2', 'addr', 'Osu', 'Accra', 5.57, -0.19, 'approved', 'active', 1) RETURNING id`)).id;
  await db.run('INSERT INTO inventory (pharmacy_id, medicine_id, price, quantity) VALUES (?, ?, 22, 50)', ph2, T3.insMed);
  const mine = (await call('GET', `/medicines/${T3.insMed}/pharmacies?sort=price`, null, T3.tp)).body;
  assert.equal(mine.pharmacies[0].pharmacy.id, S.ph); assert.equal(mine.cheapest, 21.6);
  const anon = (await call('GET', `/medicines/${T3.insMed}/pharmacies?sort=price`)).body;
  assert.equal(anon.pharmacies[0].pharmacy.id, ph2); assert.equal(anon.cheapest, 22);
});

test('order charges insured price and records it', async () => {
  const r = await order();
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const o = (await call('GET', `/patient/orders/${r.body.order.id}`, null, T3.tp)).body.order;
  assert.deepEqual([o.items[0].unitPrice, o.items[0].listPrice, o.items[0].priceTag], [21.6, 24, 'insured']);
  assert.equal(o.subtotal, 43.2);
});

test('expired card pays normal price', async () => {
  await db.run('UPDATE insurance_cards SET expires_on = ? WHERE patient_id = ?', addDays(todayUtc(), -1), T3.pid);
  const r = await order();
  const o = (await call('GET', `/patient/orders/${r.body.order.id}`, null, T3.tp)).body.order;
  assert.deepEqual([o.items[0].unitPrice, o.items[0].listPrice, o.items[0].priceTag], [24, null, null]);
  assert.equal(o.subtotal, 48);
});

test('search minPrice uses sale price', async () => {
  const res = (await call('GET', '/medicines/search?q=Zincovit')).body.results;
  assert.equal(res[0].minPrice, 21.6);
});
