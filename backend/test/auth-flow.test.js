// Sign-up, login, lockout, two-step login and devices, over HTTP.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as OTPAuth from 'otpauth';
import jwt from 'jsonwebtoken';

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
const { config } = await import('../src/config.js');
const { setEmailSender } = await import('../src/modules/identity/index.js');
const { hashPassword } = await import('../src/modules/identity/passwords.js');

const mail = [];
setEmailSender({ name: 'fake', send: async (m) => { mail.push(m); } });

let server, base;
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
// Each authenticator code works once: setup uses the previous step's code, sign-in the current one.
const totpCode = (secret, steps = 0) => new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret), period: 30, digits: 6 }).generate({ timestamp: Date.now() + steps * 30_000 });
const S = {};
const KOFI = { firstName: 'Kofi', lastName: 'Boateng', phone: '020 123 4567', email: ' Kofi@Example.com ', password: 'Sunrise2024x' };

test('patient signs up with email code and terms', async () => {
  const reg = await call('POST', '/patient/auth/register', { body: { ...KOFI, acceptTerms: true } });
  assert.equal(reg.status, 201, reg.error);
  assert.equal(reg.needsVerification, true);
  assert.equal(reg.email, 'kofi@example.com');
  assert.equal(reg.sentTo, 'k***@example.com');
  assert.equal(mail.at(-1).to, 'kofi@example.com');
  assert.ok(mail.at(-1).text.includes(reg.devOtp));
  const v = await call('POST', '/patient/auth/verify-email', { body: { email: 'KOFI@example.com', code: reg.devOtp } });
  assert.equal(v.status, 200, v.error);
  assert.equal(v.patient.emailVerified, true);
  assert.equal(v.patient.emailMissing, false);
  S.kofi = v.token;
  const row = await db.get(`SELECT consent_version, consented_at FROM patients WHERE email = 'kofi@example.com'`);
  assert.ok(row.consent_version && row.consented_at);
  const health = await call('GET', '/health');
  assert.equal(health.codes, 'email');
});

test('sign-up without acceptTerms or with a weak password is refused', async () => {
  const noTerms = await call('POST', '/patient/auth/register', { body: { ...KOFI, phone: '020 999 0000', email: 'x@example.com' } });
  assert.equal(noTerms.status, 400);
  assert.match(noTerms.error, /Terms/);
  const weak = await call('POST', '/patient/auth/register', { body: { ...KOFI, phone: '020 999 0001', email: 'y@example.com', password: 'password1', acceptTerms: true } });
  assert.equal(weak.status, 400);
  assert.match(weak.error, /common/);
});

test('login by phone or by email, any case or spaces', async () => {
  for (const login of ['020 123 4567', '  KOFI@example.COM ']) {
    const r = await call('POST', '/patient/auth/login', { body: { login, password: KOFI.password } });
    assert.ok(r.token, `${login}: ${r.error}`);
  }
  const legacy = await call('POST', '/patient/auth/login', { body: { phone: '0201234567', password: KOFI.password } });
  assert.ok(legacy.token, 'older app versions still send { phone }');
  const wrong = await call('POST', '/patient/auth/login', { body: { login: 'nobody@example.com', password: 'x' } });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.error, 'Wrong phone number, email or password');
});

test('existing verified patient without email logs in; profile has emailMissing true', async () => {
  await db.run(`INSERT INTO patients (first_name, last_name, phone, password_hash, phone_verified) VALUES ('Old','User','+233205550000', ?, 1)`, await hashPassword('Legacy123'));
  const r = await call('POST', '/patient/auth/login', { body: { login: '0205550000', password: 'Legacy123' } });
  assert.equal(r.status, 200, r.error);
  assert.equal(r.patient.emailMissing, true);
  assert.equal(r.patient.emailVerified, false);
});

test('old token without session id gets 401 Session expired', async () => {
  const id = (await db.get(`SELECT id FROM patients WHERE email = 'kofi@example.com'`)).id;
  const old = jwt.sign({ role: 'patient' }, config.jwtSecret, { subject: String(id), expiresIn: '90d' });
  const r = await call('GET', '/patient/me', { token: old });
  assert.equal(r.status, 401);
  assert.equal(r.error, 'Session expired, please sign in again');
});

test('locked account answers like a wrong password and emails the owner', async () => {
  const before = mail.length;
  for (let i = 0; i < 5; i++) {
    const r = await call('POST', '/patient/auth/login', { body: { login: 'kofi@example.com', password: 'nope1234' } });
    assert.equal(r.error, 'Wrong phone number, email or password');
  }
  const right = await call('POST', '/patient/auth/login', { body: { login: 'kofi@example.com', password: KOFI.password } });
  assert.equal(right.status, 401);
  assert.equal(right.error, 'Wrong phone number, email or password');
  const notice = mail.slice(before).find((m) => m.to === 'kofi@example.com');
  assert.ok(notice && /sign in/i.test(notice.subject));
  await db.run(`UPDATE patients SET locked_until = NULL WHERE email = 'kofi@example.com'`);
});

test('2FA login with app code, then with backup code; reused backup code fails', async () => {
  const setup = await call('POST', '/patient/security/2fa/setup', { token: S.kofi });
  assert.equal(setup.status, 200, setup.error);
  const conf = await call('POST', '/patient/security/2fa/confirm', { token: S.kofi, body: { code: totpCode(setup.secret, -1) } });
  assert.equal(conf.backupCodes.length, 10);
  const sec = await call('GET', '/patient/security', { token: S.kofi });
  assert.equal(sec.twoFactor, true);

  const l1 = await call('POST', '/patient/auth/login', { body: { login: 'kofi@example.com', password: KOFI.password } });
  assert.equal(l1.needs2fa, true);
  assert.equal(l1.token, undefined);
  const ok1 = await call('POST', '/patient/auth/2fa', { body: { challenge: l1.challenge, code: totpCode(setup.secret) } });
  assert.ok(ok1.token, ok1.error);
  S.kofi = ok1.token;

  const l2 = await call('POST', '/patient/auth/login', { body: { login: 'kofi@example.com', password: KOFI.password } });
  const ok2 = await call('POST', '/patient/auth/2fa', { body: { challenge: l2.challenge, code: conf.backupCodes[0] } });
  assert.ok(ok2.token, ok2.error);
  const l3 = await call('POST', '/patient/auth/login', { body: { login: 'kofi@example.com', password: KOFI.password } });
  const reuse = await call('POST', '/patient/auth/2fa', { body: { challenge: l3.challenge, code: conf.backupCodes[0] } });
  assert.equal(reuse.status, 401);
});

test('sign out everywhere invalidates other tokens', async () => {
  const sec = await call('GET', '/patient/security', { token: S.kofi });
  assert.ok(sec.sessions.length >= 2);
  assert.ok(sec.sessions.some((s) => s.current));
  const r = await call('POST', '/patient/security/sessions/revoke-all', { token: S.kofi });
  assert.equal(r.status, 200, r.error);
  const after = await call('GET', '/patient/security', { token: S.kofi });
  assert.equal(after.sessions.length, 1);
  const other = (await db.get(`SELECT id FROM sessions WHERE revoked_at IS NOT NULL LIMIT 1`));
  assert.ok(other);
});

test('pharmacy must verify email before admins are notified; forgot/reset password works', async () => {
  const reg = await call('POST', '/pharmacy/auth/register', { body: {
    name: 'Verify Pharmacy', ownerName: 'Esi', email: 'Esi@Pharm.gh', phone: '0207776666', password: 'pharmacy2024',
    licenseNumber: 'PC/9', address: '9 Road', area: 'Osu', lat: 5.55, lng: -0.18, acceptTerms: true,
  } });
  assert.equal(reg.status, 201, reg.error);
  assert.equal(reg.needsVerification, true);
  assert.equal(reg.token, undefined);
  const notes = async () => Number((await db.get(`SELECT COUNT(*) AS n FROM notifications WHERE recipient_type = 'admin' AND type = 'pharmacy_request'`)).n);
  assert.equal(await notes(), 0);
  const early = await call('POST', '/pharmacy/auth/login', { body: { email: 'esi@pharm.gh', password: 'pharmacy2024' } });
  assert.equal(early.needsVerification, true);
  const v = await call('POST', '/pharmacy/auth/verify-email', { body: { email: 'esi@pharm.gh', code: early.devOtp } });
  assert.equal(v.status, 200, v.error);
  assert.equal(v.pharmacy.approvalStatus, 'pending');
  assert.equal(await notes(), 1);
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(await db.get(`SELECT id FROM audit_log WHERE action = 'account.email_verified' AND actor_type = 'pharmacy'`), 'email confirmation is logged');

  const f = await call('POST', '/pharmacy/auth/forgot-password', { body: { email: 'ESI@pharm.gh' } });
  assert.equal(f.sent, true);
  const nobody = await call('POST', '/pharmacy/auth/forgot-password', { body: { email: 'nobody@pharm.gh' } });
  assert.deepEqual(Object.keys(nobody).sort(), Object.keys(f).filter((k) => k !== 'devOtp').sort(), 'same answer whether or not the account exists');
  const reset = await call('POST', '/pharmacy/auth/reset-password', { body: { email: 'esi@pharm.gh', code: f.devOtp, password: 'newPharm123' } });
  assert.ok(reset.token, reset.error);
  const login = await call('POST', '/pharmacy/auth/login', { body: { email: 'esi@pharm.gh', password: 'newPharm123' } });
  assert.ok(login.token, login.error);
});

test('admin 2FA login', async () => {
  const a = await call('POST', '/admin/auth/login', { body: { email: 'admin@test.gh', password: 'Admin@12345' } });
  assert.ok(a.token, a.error);
  const setup = await call('POST', '/admin/security/2fa/setup', { token: a.token });
  await call('POST', '/admin/security/2fa/confirm', { token: a.token, body: { code: totpCode(setup.secret, -1) } });
  const l = await call('POST', '/admin/auth/login', { body: { email: 'admin@test.gh', password: 'Admin@12345' } });
  assert.equal(l.needs2fa, true);
  const ok = await call('POST', '/admin/auth/2fa', { body: { challenge: l.challenge, code: totpCode(setup.secret) } });
  assert.ok(ok.token, ok.error);
  assert.equal(ok.admin.email, 'admin@test.gh');
});

test('changing email needs the new address verified; a taken email is refused', async () => {
  const reg = await call('POST', '/patient/auth/register', { body: { firstName: 'Abena', lastName: 'K', phone: '020 444 5555', email: 'abena@example.com', password: 'Harmattan77', acceptTerms: true } });
  const v = await call('POST', '/patient/auth/verify-email', { body: { email: 'abena@example.com', code: reg.devOtp } });
  const before = mail.length;
  const ch = await call('PATCH', '/patient/me', { token: v.token, body: { email: ' Abena.New@Example.com ' } });
  assert.equal(ch.status, 200, ch.error);
  assert.equal(ch.patient.email, 'abena.new@example.com');
  assert.equal(ch.patient.emailVerified, false);
  assert.equal(ch.emailCodeSentTo, 'a***@example.com');
  const code = mail.slice(before).find((m) => m.to === 'abena.new@example.com').text.match(/\d{6}/)[0];
  const ok = await call('POST', '/patient/auth/verify-email', { body: { email: 'abena.new@example.com', code } });
  assert.equal(ok.patient.emailVerified, true);
  const taken = await call('PATCH', '/patient/me', { token: v.token, body: { email: 'KOFI@example.com' } });
  assert.equal(taken.status, 409);
  const same = await call('PATCH', '/patient/me', { token: v.token, body: { email: 'abena.new@example.com', firstName: 'Abby' } });
  assert.equal(same.patient.emailVerified, true, 'saving the same email keeps it verified');
});

test('signing out ends the session on the server', async () => {
  const r = await call('POST', '/patient/auth/login', { body: { login: 'abena.new@example.com', password: 'Harmattan77' } });
  const out = await call('POST', '/patient/security/logout', { token: r.token });
  assert.equal(out.status, 200, out.error);
  assert.equal((await call('GET', '/patient/me', { token: r.token })).status, 401);
});
