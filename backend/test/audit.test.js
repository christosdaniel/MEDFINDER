// Security audit log: events recorded by subscribers, filters and 2FA reset for admins.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as OTPAuth from 'otpauth';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
process.env.ADMIN_EMAIL = 'admin@test.gh';
process.env.ADMIN_PASSWORD = 'Admin@12345';
process.env.PHOTO_LOOKUP = 'off';
process.env.RATE_LIMIT_DISABLED = '1';
process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { createApp } = await import('../src/app.js');
const { ensureAdmin } = await import('../src/seed.js');
const { db, dbReady, closeDb } = await import('../src/db.js');

let server, base, admin;
before(async () => {
  await dbReady; await ensureAdmin();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => { server.close(); await closeDb(); });
async function call(method, url, { token, body } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(base + url, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
}
const settle = () => new Promise((r) => setTimeout(r, 50));

test('failed login and 2FA enable appear in the audit log without secrets', async () => {
  await call('POST', '/admin/auth/login', { body: { email: 'admin@test.gh', password: 'wrong-password1' } });
  admin = (await call('POST', '/admin/auth/login', { body: { email: 'admin@test.gh', password: 'Admin@12345' } })).token;
  const setup = await call('POST', '/admin/security/2fa/setup', { token: admin });
  const code = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setup.secret), period: 30, digits: 6 }).generate();
  await call('POST', '/admin/security/2fa/confirm', { token: admin, body: { code } });
  await settle();
  const r = await call('GET', '/admin/audit', { token: admin });
  assert.equal(r.status, 200, r.error);
  const actions = r.entries.map((e) => e.action);
  for (const a of ['auth.login_failed', 'auth.login', 'auth.2fa_enabled']) assert.ok(actions.includes(a), `${a} missing from ${actions}`);
  const failed = r.entries.find((e) => e.action === 'auth.login_failed');
  assert.equal(failed.actorType, 'admin');
  assert.equal(failed.actorName, 'MedFinder Admin');
  assert.ok(failed.ip);
  const raw = JSON.stringify(r.entries);
  for (const secret of [setup.secret, code, 'Admin@12345', 'wrong-password1']) assert.ok(!raw.includes(secret), 'no secrets in the log');
});

test('admin filters by action and date', async () => {
  const only = await call('GET', '/admin/audit?action=auth.login_failed', { token: admin });
  assert.ok(only.entries.length >= 1);
  assert.ok(only.entries.every((e) => e.action === 'auth.login_failed'));
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const none = await call('GET', `/admin/audit?from=${tomorrow}`, { token: admin });
  assert.equal(none.entries.length, 0);
  const byType = await call('GET', '/admin/audit?actorType=admin&limit=2', { token: admin });
  assert.ok(byType.entries.length <= 2 && byType.entries.every((e) => e.actorType === 'admin'));
});

test("admin resets a pharmacy's 2FA and it is logged", async () => {
  const p = await db.get(`INSERT INTO pharmacies (name, owner_name, email, phone, password_hash, license_number, address, sync_key, totp_enabled, totp_secret_enc)
    VALUES ('Lost Phone Pharmacy','Yaw','lost@ph.gh','+233200001111','x','PC/77','1 St','k-lost', 1, 'abc') RETURNING id`);
  const r = await call('POST', `/admin/users/pharmacy/${p.id}/reset-2fa`, { token: admin });
  assert.equal(r.status, 200, r.error);
  const row = await db.get('SELECT totp_enabled, totp_secret_enc FROM pharmacies WHERE id = ?', p.id);
  assert.deepEqual([row.totp_enabled, row.totp_secret_enc], [0, null]);
  await settle();
  const log = await call('GET', '/admin/audit?action=admin.reset_2fa', { token: admin });
  assert.equal(log.entries[0].target, `pharmacy:${p.id}`);
  const bad = await call('POST', '/admin/users/nobody/1/reset-2fa', { token: admin });
  assert.equal(bad.status, 400);
});

test('admin profile reports two-step login; new admins need a strong password', async () => {
  const me = await call('GET', '/admin/me', { token: admin });
  assert.equal(me.admin.twoFactor, true);
  const weak = await call('POST', '/admin/admins', { token: admin, body: { name: 'B', email: 'b@test.gh', password: 'password1' } });
  assert.equal(weak.status, 400);
  const ok = await call('POST', '/admin/admins', { token: admin, body: { name: 'B', email: ' B@Test.gh ', password: 'Ridge-road-42' } });
  assert.equal(ok.status, 201, ok.error);
  assert.ok(await db.get(`SELECT id FROM admins WHERE email = 'b@test.gh'`));
});
