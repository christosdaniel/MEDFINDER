// Payments: pharmacy payout accounts and MedFinder's commission.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as OTPAuth from 'otpauth';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
delete process.env.PAYSTACK_SECRET_KEY;
process.env.PHOTO_LOOKUP = 'off';
process.env.RATE_LIMIT_DISABLED = '1';
process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { createApp } = await import('../src/app.js');
const { db, dbReady, closeDb } = await import('../src/db.js');
const { identity, setEmailSender } = await import('../src/modules/identity/index.js');
const { hashPassword } = await import('../src/modules/identity/passwords.js');
const { getGateway } = await import('../src/modules/payments/index.js');

let base, server;
const S = {};
const sent = [];
const token = async (type, id) => (await identity.sessions.start({ accountType: type, accountId: id })).token;
const mkPharmacy = async (name) => (await db.get(`INSERT INTO pharmacies (name, owner_name, email, phone, password_hash, license_number, address, area, city, lat, lng, approval_status, subscription_status, email_verified)
  VALUES (?, 'O', ?, ?, ?, ?, 'addr', 'Area', 'Accra', 5.6, -0.2, 'approved', 'active', 1) RETURNING id`, name, `${name.replace(/\W/g, '')}@x.gh`, `+2332441${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}`, await hashPassword('Pharma2024x'), `PC/${name}`)).id;
const call = async (method, path, { token: t, body } = {}) => {
  const r = await fetch(base + path, { method, headers: { ...(t ? { Authorization: `Bearer ${t}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const momo = (extra = {}) => ({ type: 'mobile_money', bankCode: 'MTN', bankName: 'MTN Mobile Money', accountNumber: '0241234567', password: 'Pharma2024x', ...extra });

before(async () => {
  await dbReady;
  setEmailSender({ name: 'test', send: async (m) => { sent.push(m); } });
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  S.phA = await mkPharmacy('Alpha Pharmacy'); S.phB = await mkPharmacy('Beta Pharmacy');
  S.tA = await token('pharmacy', S.phA); S.tB = await token('pharmacy', S.phB);
  const admin = await db.get(`INSERT INTO admins (name, email, password_hash) VALUES ('A','pay-admin@x.gh','x') RETURNING id`);
  S.tAdmin = await token('admin', admin.id);
});
after(async () => { server.close(); await closeDb(); });

test('banks and name check come from the gateway', async () => {
  const b = await call('GET', '/pharmacy/payouts/banks?type=mobile_money', { token: S.tA });
  assert.equal(b.status, 200);
  assert.ok(b.body.banks.some((x) => x.code === 'MTN'));
  const r = await call('POST', '/pharmacy/payouts/resolve', { token: S.tA, body: { bankCode: 'MTN', accountNumber: '0241234567' } });
  assert.equal(r.body.accountName, 'Test Account 4567');
  assert.equal((await call('GET', '/pharmacy/payouts/account', { token: S.tA })).body.account, null);
});

test('link a MoMo payout account: stored encrypted, only last 4 returned, subaccount created with the commission', async () => {
  await db.run(`UPDATE settings SET value = '5' WHERE key = 'commission_percent'`);
  const r = await call('PUT', '/pharmacy/payouts/account', { token: S.tA, body: momo() });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.account, { type: 'mobile_money', bankCode: 'MTN', bankName: 'MTN Mobile Money', last4: '4567', accountName: 'Test Account 4567', linked: true });
  assert.ok(!JSON.stringify(r.body).includes('0241234567'));
  const row = await db.get('SELECT * FROM pharmacy_payout_accounts WHERE pharmacy_id = ?', S.phA);
  assert.ok(!row.account_number_enc.includes('0241234567'));
  assert.match(row.subaccount_code, /^ACCT_/);
  const created = getGateway().calls.filter((c) => c.op === 'createSubaccount').at(-1).args;
  assert.deepEqual(created, { businessName: 'Alpha Pharmacy', bankCode: 'MTN', accountNumber: '0241234567', percentage: 5 });
  await db.run(`UPDATE settings SET value = '0' WHERE key = 'commission_percent'`);
});

test('bad input is refused', async () => {
  assert.equal((await call('PUT', '/pharmacy/payouts/account', { token: S.tB, body: momo({ accountNumber: '12ab' }) })).status, 400);
  assert.equal((await call('PUT', '/pharmacy/payouts/account', { token: S.tB, body: momo({ type: 'crypto' }) })).status, 400);
});

test('changing it needs the password and the 2FA code when 2FA is on', async () => {
  const wrong = await call('PUT', '/pharmacy/payouts/account', { token: S.tB, body: momo({ password: 'nope' }) });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.error, 'Password is incorrect');
  const acc = await db.get('SELECT * FROM pharmacies WHERE id = ?', S.phB);
  const setup = await identity.totp.beginSetup('pharmacy', acc);
  const at = (steps) => new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setup.secret), period: 30, digits: 6 }).generate({ timestamp: Date.now() + steps * 30_000 });
  await identity.totp.confirmSetup('pharmacy', S.phB, at(0));
  const noCode = await call('PUT', '/pharmacy/payouts/account', { token: S.tB, body: momo() });
  assert.equal(noCode.status, 400);
  assert.equal(noCode.body.error, 'Incorrect code');
  const ok = await call('PUT', '/pharmacy/payouts/account', { token: S.tB, body: momo({ code: at(1) }) });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
});

test('change is audited and the pharmacy is emailed', async () => {
  sent.length = 0;
  const r = await call('PUT', '/pharmacy/payouts/account', { token: S.tA, body: momo({ accountNumber: '0209998888', bankCode: 'VOD', bankName: 'Telecel Cash' }) });
  assert.equal(r.status, 200);
  assert.equal(r.body.account.last4, '8888');
  const log = await db.get(`SELECT * FROM audit_log WHERE action = 'payout.account_changed' AND target = ? ORDER BY id DESC LIMIT 1`, `pharmacy:${S.phA}`);
  assert.ok(log);
  assert.ok(!JSON.stringify(log).includes('0209998888'));
  const mail = sent.find((m) => m.to === 'AlphaPharmacy@x.gh');
  assert.ok(mail, 'email sent');
  assert.equal(mail.subject, 'Your MedFinder payout account was changed');
  assert.match(mail.text, /8888/);
  assert.ok(!mail.text.includes('0209998888'));
  const updated = getGateway().calls.filter((c) => c.op === 'updateSubaccount').at(-1).args;
  assert.equal(updated.accountNumber, '0209998888');
});

test('commission change updates existing subaccounts', async () => {
  const before = getGateway().calls.filter((c) => c.op === 'updateSubaccount').length;
  const bad = await call('PATCH', '/admin/settings', { token: S.tAdmin, body: { commission_percent: 40 } });
  assert.equal(bad.status, 400);
  const r = await call('PATCH', '/admin/settings', { token: S.tAdmin, body: { commission_percent: 3 } });
  assert.equal(r.status, 200);
  const ups = getGateway().calls.filter((c) => c.op === 'updateSubaccount').slice(before);
  assert.equal(ups.length, 2);
  assert.ok(ups.every((u) => u.args.percentage === 3));
});

test('pharmacy can turn off rider collects cash', async () => {
  assert.equal((await call('GET', '/pharmacy/me', { token: S.tA })).body.pharmacy.riderCollectsCash, true);
  const r = await call('PATCH', '/pharmacy/me', { token: S.tA, body: { riderCollectsCash: false } });
  assert.equal(r.status, 200);
  assert.equal((await db.get('SELECT rider_collects_cash FROM pharmacies WHERE id = ?', S.phA)).rider_collects_cash, 0);
});

test('bank list shows each bank once even when Paystack repeats it', async () => {
  const g = getGateway();
  const orig = g.listBanks;
  g.listBanks = async () => [{ code: '030100', name: 'Absa Bank Ghana Limited' }, { code: '030100', name: 'Absa Bank Ghana Ltd' }, { code: '280100', name: 'Access Bank' }];
  try {
    const b = await call('GET', '/pharmacy/payouts/banks?type=bank', { token: S.tA });
    assert.deepEqual(b.body.banks, [{ code: '030100', name: 'Absa Bank Ghana Limited' }, { code: '280100', name: 'Access Bank' }]);
  } finally { g.listBanks = orig; }
});
