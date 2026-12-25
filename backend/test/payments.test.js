// Payments: pay in the app, confirm with the gateway, refunds.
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
const { identity, setEmailSender } = await import('../src/modules/identity/index.js');
const { getGateway, payments } = await import('../src/modules/payments/index.js');
const { expireUnpaid } = await import('../src/modules/payments/jobs.js');

let base, server;
const S = {};
const sent = [];
const token = async (type, id) => (await identity.sessions.start({ accountType: type, accountId: id })).token;
let n = 0;
const mkPatient = async () => { n++; return (await db.get(`INSERT INTO patients (first_name, last_name, phone, email, password_hash, email_verified) VALUES ('Ama','Owusu',?, ?, 'x', 1) RETURNING id`, `+23320800${String(n).padStart(4, '0')}`, `ama${n}@x.gh`)).id; };
const mkPharmacy = async (name, { payout = true, riderCash = 1 } = {}) => {
  const id = (await db.get(`INSERT INTO pharmacies (name, owner_name, email, phone, password_hash, license_number, address, area, city, lat, lng, approval_status, subscription_status, email_verified, offers_delivery, delivery_fee, rider_collects_cash)
    VALUES (?, 'O', ?, ?, 'x', ?, 'addr', 'Area', 'Accra', 5.6, -0.2, 'approved', 'active', 1, 1, 10, ?) RETURNING id`, name, `${name.replace(/\W/g, '')}@x.gh`, `+2332442${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}`, `PC/${name}`, riderCash)).id;
  if (payout) await db.run(`INSERT INTO pharmacy_payout_accounts (pharmacy_id, type, bank_code, account_number_enc, last4, subaccount_code) VALUES (?, 'mobile_money', 'MTN', 'enc', '4567', ?)`, id, `ACCT_${id}`);
  return id;
};
const mkMed = async (name, rx) => (await db.get(`INSERT INTO medicines (name, strength, form, requires_prescription) VALUES (?, '500mg', 'Tablets', ?) RETURNING id`, name, rx ? 1 : 0)).id;
const call = async (method, path, { token: t, body, raw, headers = {}, redirect = 'follow' } = {}) => {
  const h = { ...headers };
  if (t) h.Authorization = `Bearer ${t}`;
  if (body) h['Content-Type'] = 'application/json';
  const r = await fetch(base + path, { method, headers: h, body: raw ?? (body ? JSON.stringify(body) : undefined), redirect });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, location: r.headers.get('location'), body: ct.includes('json') ? await r.json() : await r.text() };
};
const order = (t, pharmacyId, extra = {}) => call('POST', '/patient/orders', { token: t, body: { pharmacyId, method: 'pickup', items: [{ medicineId: S.para, quantity: 2 }], ...extra } });
const onlineOrder = async (t = S.t1, ph = S.phA, extra = {}) => {
  const r = await order(t, ph, { paymentMethod: 'online', ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.order;
};
const pay = async (o, t = S.t1, returnTo = 'medfinder://order/' + o.id) => {
  const r = await call('POST', `/patient/orders/${o.id}/pay`, { token: t, body: { returnTo } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return (await db.get('SELECT reference FROM payments WHERE order_id = ? ORDER BY id DESC LIMIT 1', o.id)).reference;
};
const webhook = (event, data) => {
  const raw = JSON.stringify({ event, data });
  const sig = crypto.createHmac('sha512', 'fake').update(raw).digest('hex');
  return call('POST', '/payments/paystack/webhook', { raw, headers: { 'Content-Type': 'application/json', 'x-paystack-signature': sig } });
};
const newOrderNotes = async (orderId) => Number((await db.get(`SELECT COUNT(*) AS n FROM notifications WHERE type = 'new_order' AND data LIKE ?`, `%"orderId":${orderId}%`)).n);

before(async () => {
  await dbReady;
  setEmailSender({ name: 'test', send: async (m) => { sent.push(m); } });
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  await db.run(`UPDATE feature_flags SET enabled = 1 WHERE key = 'online_payments'`);
  S.p1 = await mkPatient(); S.t1 = await token('patient', S.p1);
  S.para = await mkMed('Paracetamol', false); S.amox = await mkMed('Amoxicillin', true);
  S.phA = await mkPharmacy('Alpha Pharmacy');
  S.phNoPayout = await mkPharmacy('Cash Only Pharmacy', { payout: false, riderCash: 0 });
  for (const ph of [S.phA, S.phNoPayout]) {
    await db.run('INSERT INTO inventory (pharmacy_id, medicine_id, price, quantity) VALUES (?, ?, 5, 500)', ph, S.para);
    await db.run('INSERT INTO inventory (pharmacy_id, medicine_id, price, quantity) VALUES (?, ?, 20, 500)', ph, S.amox);
  }
  S.tA = await token('pharmacy', S.phA);
  S.admin = (await db.get(`INSERT INTO admins (name, email, password_hash) VALUES ('A','pay2@x.gh','x') RETURNING id`)).id;
  S.tAdmin = await token('admin', S.admin);
});
after(async () => { server.close(); await closeDb(); });

test('options: online only with flag, gateway and payout account; cash on delivery only when the rider collects cash', async () => {
  const a = await call('GET', `/patient/payments/options?pharmacyId=${S.phA}&method=delivery`, { token: S.t1 });
  assert.deepEqual(a.body, { online: true, cash: true, cashText: 'Pay on delivery' });
  const b = await call('GET', `/patient/payments/options?pharmacyId=${S.phNoPayout}&method=delivery`, { token: S.t1 });
  assert.deepEqual(b.body, { online: false, cash: false, cashText: 'Pay on delivery' });
  const c = await call('GET', `/patient/payments/options?pharmacyId=${S.phNoPayout}&method=pickup`, { token: S.t1 });
  assert.deepEqual(c.body, { online: false, cash: true, cashText: 'Pay at pickup' });
  await db.run(`UPDATE feature_flags SET enabled = 0 WHERE key = 'online_payments'`);
  assert.equal((await call('GET', `/patient/payments/options?pharmacyId=${S.phA}&method=pickup`, { token: S.t1 })).body.online, false);
  await db.run(`UPDATE feature_flags SET enabled = 1 WHERE key = 'online_payments'`);
  // The server enforces the same rules.
  const noOnline = await order(S.t1, S.phNoPayout, { paymentMethod: 'online' });
  assert.equal(noOnline.status, 400);
  assert.equal(noOnline.body.error, "Paying in the app isn't available for this pharmacy. Choose cash.");
  const noCash = await order(S.t1, S.phNoPayout, { method: 'delivery', deliveryAddress: 'House 4, Osu', paymentMethod: 'cash' });
  assert.equal(noCash.status, 400);
  assert.equal(noCash.body.error, "Cash Only Pharmacy doesn't collect cash on delivery. Pay in the app or choose pickup.");
});

test('online order waits for payment and the pharmacy cannot see it', async () => {
  const o = await onlineOrder();
  assert.equal(o.status, 'awaiting_payment');
  assert.equal(o.statusText, 'Waiting for payment');
  assert.equal(await newOrderNotes(o.id), 0);
  const list = await call('GET', '/pharmacy/orders', { token: S.tA });
  assert.ok(!list.body.orders.some((x) => x.id === o.id));
  assert.equal(list.body.counts.awaiting_payment, undefined);
  assert.equal((await call('GET', `/pharmacy/orders/${o.id}`, { token: S.tA })).status, 404);
  assert.equal((await call('POST', `/pharmacy/orders/${o.id}/status`, { token: S.tA, body: { status: 'accepted' } })).status, 404);
  const dash = await call('GET', '/pharmacy/dashboard', { token: S.tA });
  assert.ok(!dash.body.recentOrders.some((x) => x.id === o.id));
  assert.equal(dash.body.stats.ordersToday, 0);
  S.waiting = o;
});

test('gateway receives no medicine names or address, and the exact total in pesewas', async () => {
  const o = await onlineOrder(S.t1, S.phA, { method: 'delivery', deliveryAddress: 'House 9, Labone', note: 'gate is blue' });
  await pay(o);
  const init = getGateway().calls.filter((c) => c.op === 'initialize').at(-1).args;
  assert.equal(init.amount, Math.round(o.total * 100));
  assert.equal(init.amount, 2000); // 2 × 5 + 10 delivery
  assert.equal(init.email, 'ama1@x.gh');
  assert.equal(init.subaccount, `ACCT_${S.phA}`);
  assert.deepEqual(init.metadata, { orderId: o.id });
  const sentText = JSON.stringify(init);
  for (const word of ['Paracetamol', 'Labone', 'gate']) assert.ok(!sentText.includes(word), `${word} sent to the gateway`);
});

test('returnTo outside the allowed list is refused', async () => {
  const o = await onlineOrder();
  const r = await call('POST', `/patient/orders/${o.id}/pay`, { token: S.t1, body: { returnTo: 'https://evil.example/steal' } });
  assert.equal(r.status, 400);
  assert.equal((await call('POST', `/patient/orders/${o.id}/pay`, { token: S.t1, body: { returnTo: 'exp://192.168.0.2:8081/--/order/1' } })).status, 200);
  assert.equal((await call('POST', `/patient/orders/${o.id}/pay`, { token: S.t1, body: { returnTo: 'http://localhost:8081/order/1' } })).status, 200);
  // Someone else's order can't be paid from another account.
  const p2 = await token('patient', await mkPatient());
  assert.equal((await call('POST', `/patient/orders/${o.id}/pay`, { token: p2, body: { returnTo: 'medfinder://x' } })).status, 404);
});

test('paying confirms the order once even if webhook, return and verify all arrive', async () => {
  const o = S.waiting;
  const ref = await pay(o);
  sent.length = 0;
  getGateway().complete(ref);
  const results = await Promise.all([
    webhook('charge.success', { reference: ref }),
    call('GET', `/payments/return?reference=${encodeURIComponent(ref)}`, { redirect: 'manual' }),
    call('POST', `/patient/orders/${o.id}/pay/verify`, { token: S.t1 }),
    webhook('charge.success', { reference: ref }),
  ]);
  assert.equal(results[0].status, 200);
  assert.equal(results[1].status, 302);
  assert.equal(results[1].location, `medfinder://order/${o.id}`);
  assert.equal(results[2].body.order.status, 'pending');
  const after = (await call('GET', `/patient/orders/${o.id}`, { token: S.t1 })).body.order;
  assert.equal(after.status, 'pending');
  assert.equal(after.paymentStatus, 'paid');
  assert.equal(after.paymentMethod, 'online');
  assert.equal(after.paymentReference, ref);
  assert.equal(after.paymentChannel, 'mobile_money');
  assert.ok(after.paidAt);
  assert.ok(after.timeline.some((t) => t.status === 'pending' && t.note === 'Paid in the app'));
  assert.equal(await newOrderNotes(o.id), 1);
  const receipts = sent.filter((m) => m.to === 'ama1@x.gh' && /receipt/i.test(m.subject));
  assert.equal(receipts.length, 1);
  assert.match(receipts[0].text, /GH₵ 10\.00/);
  assert.ok(!receipts[0].text.includes('Paracetamol'));
  assert.equal(Number((await db.get(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'payment.confirmed' AND target = ?`, `order:${o.id}`)).n), 1);
  // Now the pharmacy sees it.
  assert.equal((await call('GET', `/pharmacy/orders/${o.id}`, { token: S.tA })).status, 200);
  S.paid = o;
});

test('a failed payment leaves the order waiting, and paying again works', async () => {
  const o = await onlineOrder();
  const r1 = await pay(o);
  getGateway().complete(r1, { success: false });
  const v = await call('POST', `/patient/orders/${o.id}/pay/verify`, { token: S.t1 });
  assert.equal(v.body.order.status, 'awaiting_payment');
  const r2 = await pay(o);
  assert.notEqual(r1, r2);
  getGateway().complete(r2);
  assert.equal((await call('POST', `/patient/orders/${o.id}/pay/verify`, { token: S.t1 })).body.order.status, 'pending');
  // A paid order can't be paid again.
  assert.equal((await call('POST', `/patient/orders/${o.id}/pay`, { token: S.t1, body: { returnTo: 'medfinder://x' } })).status, 400);
});

test('a wrong amount is not marked paid and is audited', async () => {
  const o = await onlineOrder();
  const ref = await pay(o);
  getGateway().complete(ref, { amount: 100 });
  await webhook('charge.success', { reference: ref });
  const after = (await call('GET', `/patient/orders/${o.id}`, { token: S.t1 })).body.order;
  assert.equal(after.status, 'awaiting_payment');
  assert.equal(after.paymentStatus, 'unpaid');
  assert.equal((await db.get('SELECT status FROM payments WHERE reference = ?', ref)).status, 'mismatch');
  assert.ok(await db.get(`SELECT 1 FROM audit_log WHERE action = 'payment.mismatch' AND target = ?`, `order:${o.id}`));
  const ref2 = await pay(o);
  getGateway().complete(ref2, { currency: 'NGN' });
  await call('POST', `/patient/orders/${o.id}/pay/verify`, { token: S.t1 });
  assert.equal((await db.get('SELECT status FROM payments WHERE reference = ?', ref2)).status, 'mismatch');
});

test('webhook with a bad signature is refused', async () => {
  const raw = JSON.stringify({ event: 'charge.success', data: { reference: 'x' } });
  const r = await call('POST', '/payments/paystack/webhook', { raw, headers: { 'Content-Type': 'application/json', 'x-paystack-signature': 'nope' } });
  assert.equal(r.status, 401);
  const unknown = await webhook('charge.success', { reference: 'does-not-exist' });
  assert.equal(unknown.status, 200);
});

test('the local checkout page completes a payment', async () => {
  const o = await onlineOrder();
  const r = await call('POST', `/patient/orders/${o.id}/pay`, { token: S.t1, body: { returnTo: 'medfinder://order/' + o.id } });
  const page = await fetch(r.body.url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Pay GH₵ 10\.00/);
  const ref = new URL(r.body.url).searchParams.get('reference');
  const done = await call('POST', '/payments/fake/complete', { raw: `reference=${encodeURIComponent(ref)}&outcome=success`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
  assert.equal(done.status, 302);
  const back = await call('GET', done.location.replace(/^.*\/api/, ''), { redirect: 'manual' });
  assert.equal(back.location, `medfinder://order/${o.id}`);
  assert.equal((await call('GET', `/patient/orders/${o.id}`, { token: S.t1 })).body.order.status, 'pending');
});

test('unpaid orders expire after 30 minutes', async () => {
  const o = await onlineOrder();
  const fresh = await onlineOrder();
  await db.run(`UPDATE orders SET created_at = now() - interval '31 minutes' WHERE id = ?`, o.id);
  await expireUnpaid(db);
  const after = (await call('GET', `/patient/orders/${o.id}`, { token: S.t1 })).body.order;
  assert.equal(after.status, 'cancelled');
  assert.ok(after.timeline.some((t) => t.note === 'Not paid in time'));
  assert.equal((await call('GET', `/patient/orders/${fresh.id}`, { token: S.t1 })).body.order.status, 'awaiting_payment');
  S.expired = o;
});

test('old clients: cash and momo orders still work', async () => {
  const cash = await order(S.t1, S.phA);
  assert.equal(cash.status, 201);
  assert.equal(cash.body.order.status, 'pending');
  assert.equal(await newOrderNotes(cash.body.order.id), 1);
  const momo = await order(S.t1, S.phA, { paymentMethod: 'momo' });
  assert.equal(momo.status, 201);
  assert.equal(momo.body.order.paymentMethod, 'momo');
  S.cash = cash.body.order;
});

test('the payments module exposes confirm for other modules', () => {
  assert.equal(typeof payments.confirm, 'function');
});

// ---------- Refunds ----------
const paidOrder = async (extra = {}) => {
  const o = await onlineOrder(S.t1, S.phA, extra);
  const ref = await pay(o);
  getGateway().complete(ref);
  const v = await call('POST', `/patient/orders/${o.id}/pay/verify`, { token: S.t1 });
  assert.equal(v.body.order.status, 'pending');
  return { ...v.body.order, ref };
};
const refundCalls = (ref) => getGateway().calls.filter((c) => c.op === 'refund' && c.args.reference === ref).length;
const seen = async (id) => (await call('GET', `/patient/orders/${id}`, { token: S.t1 })).body.order;

test('refund when the pharmacy declines a paid order', async () => {
  const o = await paidOrder();
  const r = await call('POST', `/pharmacy/orders/${o.id}/status`, { token: S.tA, body: { status: 'rejected', note: 'Out of stock' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const after = await seen(o.id);
  assert.equal(after.paymentStatus, 'refunded');
  assert.equal(after.refundStatus, 'refunded');
  assert.equal(refundCalls(o.ref), 1);
  assert.ok(await db.get(`SELECT 1 FROM notifications WHERE recipient_type = 'patient' AND recipient_id = ? AND body = ?`, S.p1, 'Refund started. It can take a few days to reach your MoMo or card.'));
  assert.ok(await db.get(`SELECT 1 FROM audit_log WHERE action = 'payment.refund_started' AND target = ?`, `order:${o.id}`));
});

test('refund when the prescription is declined', async () => {
  const o = await onlineOrder(S.t1, S.phA, { items: [{ medicineId: S.amox, quantity: 1 }] });
  const ref = await pay(o); getGateway().complete(ref);
  await call('POST', `/patient/orders/${o.id}/pay/verify`, { token: S.t1 });
  const r = await call('POST', `/pharmacy/orders/${o.id}/prescription`, { token: S.tA, body: { decision: 'rejected', reason: 'expired' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await seen(o.id)).paymentStatus, 'refunded');
  assert.equal(refundCalls(ref), 1);
});

test('refund when the patient cancels', async () => {
  const o = await paidOrder();
  const r = await call('POST', `/patient/orders/${o.id}/cancel`, { token: S.t1 });
  assert.equal(r.status, 200);
  assert.equal((await seen(o.id)).refundStatus, 'refunded');
  // An order still waiting for payment can be cancelled too, with nothing to refund.
  const w = await onlineOrder();
  assert.equal((await seen(w.id)).canCancel, true);
  const c = await call('POST', `/patient/orders/${w.id}/cancel`, { token: S.t1 });
  assert.equal(c.status, 200);
  assert.equal((await seen(w.id)).status, 'cancelled');
  assert.equal((await seen(w.id)).refundStatus, null);
});

test('refund when the pharmacy cancels after accepting', async () => {
  const o = await paidOrder();
  assert.equal((await call('POST', `/pharmacy/orders/${o.id}/status`, { token: S.tA, body: { status: 'accepted' } })).status, 200);
  assert.equal((await call('POST', `/pharmacy/orders/${o.id}/status`, { token: S.tA, body: { status: 'cancelled', note: 'Fridge broke' } })).status, 200);
  assert.equal((await seen(o.id)).refundStatus, 'refunded');
  assert.equal(refundCalls(o.ref), 1);
});

test('payment arriving after expiry is refunded', async () => {
  const o = await onlineOrder();
  const ref = await pay(o);
  await db.run(`UPDATE orders SET created_at = now() - interval '31 minutes' WHERE id = ?`, o.id);
  await expireUnpaid(db);
  getGateway().complete(ref);
  await webhook('charge.success', { reference: ref });
  const after = await seen(o.id);
  assert.equal(after.status, 'cancelled');
  assert.equal(after.paymentStatus, 'refunded');
  assert.equal(refundCalls(ref), 1);
  assert.equal(await newOrderNotes(o.id), 0);
  assert.equal((await call('GET', `/pharmacy/orders/${o.id}`, { token: S.tA })).status, 404);
});

test('a pending refund is finished by the refund webhook', async () => {
  getGateway().refundResult = 'pending';
  const o = await paidOrder();
  await call('POST', `/patient/orders/${o.id}/cancel`, { token: S.t1 });
  assert.equal((await seen(o.id)).refundStatus, 'pending');
  assert.equal((await seen(o.id)).paymentStatus, 'refund_pending');
  await webhook('refund.processed', { transaction_reference: o.ref });
  assert.equal((await seen(o.id)).refundStatus, 'refunded');
  getGateway().refundResult = 'processed';
});

test('a refund the gateway rejects shows as refund_failed to the admin', async () => {
  const o = await paidOrder();
  getGateway().failRefunds = true;
  await call('POST', `/pharmacy/orders/${o.id}/status`, { token: S.tA, body: { status: 'rejected', note: 'No stock' } });
  getGateway().failRefunds = false;
  const after = await seen(o.id);
  assert.equal(after.refundStatus, 'failed');
  assert.equal(after.paymentStatus, 'refund_failed');
  assert.ok(await db.get(`SELECT 1 FROM audit_log WHERE action = 'payment.refund_failed' AND target = ?`, `order:${o.id}`));
  const list = await call('GET', '/admin/payments?status=refund_failed', { token: S.tAdmin });
  assert.equal(list.status, 200);
  const row = list.body.payments.find((p) => p.orderCode === o.code);
  assert.ok(row);
  assert.equal(row.refundStatus, 'failed');
  assert.equal(row.pharmacy, 'Alpha Pharmacy');
  assert.equal(row.amount, 10);
  assert.equal((await call('GET', '/admin/payments', { token: S.tAdmin })).body.payments.length >= 5, true);
});

test('cash orders are never refunded', async () => {
  const before = getGateway().calls.filter((c) => c.op === 'refund').length;
  const cash = (await order(S.t1, S.phA)).body.order;
  await call('POST', `/pharmacy/orders/${cash.id}/status`, { token: S.tA, body: { status: 'rejected', note: 'Closed today' } });
  assert.equal(getGateway().calls.filter((c) => c.op === 'refund').length, before);
  assert.equal((await seen(cash.id)).refundStatus, null);
});

test('privacy export lists payments without card or account data', async () => {
  const r = await call('GET', '/patient/privacy/export', { token: S.t1 });
  assert.equal(r.status, 200);
  const list = r.body.payments;
  assert.ok(Array.isArray(list) && list.length >= 3, 'payments listed');
  const one = list.find((p) => p.orderCode === S.paid.code);
  assert.deepEqual(Object.keys(one).sort(), ['amount', 'method', 'orderCode', 'paidAt', 'refundStatus', 'status']);
  assert.equal(one.amount, 10);
  assert.equal(one.method, 'Mobile Money');
  assert.ok(!JSON.stringify(list).includes('ACCT_'));
});
