// Payments: the gateway Strategy (Paystack and the fake used for tests and local runs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
const { db, dbReady, closeDb } = await import('../src/db.js');
const { createGateway } = await import('../src/modules/payments/gateway.js');
after(() => closeDb());

/** A fetch stand-in that records requests and answers with the given body. */
function stubFetch(reply = { status: true, data: {} }, status = 200) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : undefined });
    return { ok: status < 300, status, json: async () => reply };
  };
  fn.calls = calls;
  return fn;
}
const paystack = (fetch) => createGateway({ isProd: true, paystack: { secretKey: 'sk_test_x' } }, { fetch });

test('paystack initialize sends pesewas, subaccount and bearer, and no medicine data', async () => {
  const f = stubFetch({ status: true, data: { authorization_url: 'https://checkout.paystack.com/abc', reference: 'MF-1-1' } });
  const g = paystack(f);
  assert.equal(g.name, 'paystack');
  const out = await g.initialize({ amount: 3350, email: 'a@b.gh', reference: 'MF-1-1', subaccount: 'ACCT_x', callbackUrl: 'https://api/x', metadata: { orderId: 7 } });
  assert.equal(out.url, 'https://checkout.paystack.com/abc');
  const c = f.calls[0];
  assert.equal(c.url, 'https://api.paystack.co/transaction/initialize');
  assert.equal(c.method, 'POST');
  assert.equal(c.headers.Authorization, 'Bearer sk_test_x');
  assert.deepEqual(c.body, { email: 'a@b.gh', amount: 3350, currency: 'GHS', reference: 'MF-1-1', callback_url: 'https://api/x', subaccount: 'ACCT_x', bearer: 'subaccount', metadata: { orderId: 7 } });
});

test('paystack verify maps status, amount, fees, channel', async () => {
  const f = stubFetch({ status: true, data: { status: 'success', amount: 3350, currency: 'GHS', fees: 65, channel: 'mobile_money', paid_at: '2026-12-25T10:00:00Z' } });
  const v = await paystack(f).verify('MF-1-1');
  assert.equal(f.calls[0].url, 'https://api.paystack.co/transaction/verify/MF-1-1');
  assert.deepEqual(v, { status: 'success', amount: 3350, currency: 'GHS', fees: 65, channel: 'mobile_money', paidAt: '2026-12-25T10:00:00Z' });
});

test('paystack refund posts the transaction reference', async () => {
  const f = stubFetch({ status: true, data: { status: 'pending' } });
  const r = await paystack(f).refund('MF-1-1');
  assert.equal(f.calls[0].url, 'https://api.paystack.co/refund');
  assert.deepEqual(f.calls[0].body, { transaction: 'MF-1-1' });
  assert.equal(r.status, 'pending');
});

test('paystack banks, resolve and subaccounts', async () => {
  const f = stubFetch({ status: true, data: [{ code: 'MTN', name: 'MTN Mobile Money' }] });
  const g = paystack(f);
  assert.deepEqual(await g.listBanks('mobile_money'), [{ code: 'MTN', name: 'MTN Mobile Money' }]);
  assert.equal(f.calls[0].url, 'https://api.paystack.co/bank?country=ghana&type=mobile_money');
  const f2 = stubFetch({ status: true, data: { subaccount_code: 'ACCT_9' } });
  const g2 = paystack(f2);
  assert.deepEqual(await g2.createSubaccount({ businessName: 'Adom', bankCode: 'MTN', accountNumber: '0241234567', percentage: 5 }), { code: 'ACCT_9' });
  assert.deepEqual(f2.calls[0].body, { business_name: 'Adom', settlement_bank: 'MTN', account_number: '0241234567', percentage_charge: 5 });
  await g2.updateSubaccount('ACCT_9', { percentage: 2 });
  assert.equal(f2.calls[1].url, 'https://api.paystack.co/subaccount/ACCT_9');
  assert.equal(f2.calls[1].method, 'PUT');
  assert.deepEqual(f2.calls[1].body, { percentage_charge: 2 });
  const f3 = stubFetch({ status: false, message: 'Could not resolve' }, 422);
  assert.deepEqual(await paystack(f3).resolveAccount({ bankCode: 'MTN', accountNumber: '0241234567' }), { accountName: null });
});

test('paystack errors become a friendly 502', async () => {
  const f = stubFetch({ status: false, message: 'boom' }, 500);
  await assert.rejects(paystack(f).verify('x'), (e) => e.status === 502 && /not responding/.test(e.message));
});

test('checkSignature accepts the right HMAC and rejects a wrong one', () => {
  const g = paystack(stubFetch());
  const body = Buffer.from('{"event":"charge.success"}');
  const sig = crypto.createHmac('sha512', 'sk_test_x').update(body).digest('hex');
  assert.equal(g.checkSignature(body, sig), true);
  assert.equal(g.checkSignature(body, sig.replace(/.$/, (c) => (c === '0' ? '1' : '0'))), false);
  assert.equal(g.checkSignature(body, undefined), false);
});

test('createGateway picks paystack with a key, fake without one outside production, null in production', () => {
  assert.equal(createGateway({ isProd: false, paystack: { secretKey: 'sk' } }).name, 'paystack');
  assert.equal(createGateway({ isProd: false, paystack: { secretKey: '' } }).name, 'fake');
  assert.equal(createGateway({ isProd: true, paystack: { secretKey: '' } }), null);
});

test('fake.complete then verify returns success with the amount', async () => {
  const g = createGateway({ isProd: false, paystack: { secretKey: '' } });
  const { url } = await g.initialize({ amount: 1200, email: 'a@b.gh', reference: 'R1', callbackUrl: 'http://x/api/payments/return', metadata: { orderId: 1 } });
  assert.match(url, /fake\/checkout\?reference=R1/);
  assert.equal((await g.verify('R1')).status, 'pending');
  g.complete('R1');
  assert.deepEqual(await g.verify('R1'), { status: 'success', amount: 1200, currency: 'GHS', fees: 23, channel: 'mobile_money', paidAt: (await g.verify('R1')).paidAt });
  g.complete('R2', { success: false });
  assert.equal((await g.verify('R2')).status, 'failed');
  assert.equal(g.calls[0].op, 'initialize');
  g.failRefunds = true;
  await assert.rejects(g.refund('R1'));
});

test('schema: payment tables and columns, flag off, commission 0', async () => {
  await dbReady;
  const cols = async (t) => (await db.all('SELECT column_name FROM information_schema.columns WHERE table_name = ?', t)).map((r) => r.column_name);
  const want = {
    payments: ['order_id', 'reference', 'amount_pesewas', 'currency', 'commission_percent', 'status', 'channel', 'gateway_fee_pesewas', 'return_to', 'paid_at', 'refund_status'],
    pharmacy_payout_accounts: ['pharmacy_id', 'type', 'bank_code', 'bank_name', 'account_number_enc', 'last4', 'account_name', 'subaccount_code'],
    orders: ['paid_at', 'payment_channel', 'payment_reference'],
    pharmacies: ['rider_collects_cash'],
  };
  for (const [t, list] of Object.entries(want)) { const have = await cols(t); for (const c of list) assert.ok(have.includes(c), `${t}.${c} missing`); }
  assert.equal((await db.get(`SELECT enabled FROM feature_flags WHERE key = 'online_payments'`)).enabled, 0);
  assert.equal((await db.get(`SELECT value FROM settings WHERE key = 'commission_percent'`)).value, '0');
});
