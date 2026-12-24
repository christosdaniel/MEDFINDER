// Identity services: codes, password policy, lockout, sessions, two-step login.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as OTPAuth from 'otpauth';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { db, dbReady, closeDb } = await import('../src/db.js');
const { config } = await import('../src/config.js');
const { createIdentityRepo } = await import('../src/modules/identity/identity.repository.js');
const { createCodeService } = await import('../src/modules/identity/codes.service.js');
const { checkPasswordPolicy } = await import('../src/modules/identity/passwords.js');
const { createLockout } = await import('../src/modules/identity/lockout.service.js');
const { createSessions } = await import('../src/modules/identity/sessions.service.js');
const { createTotp } = await import('../src/modules/identity/totp.service.js');
const { createEventBus } = await import('../src/core/events.js');

let repo, patient;
const sent = [];
const email = { name: 'fake', send: async (m) => { sent.push(m); } };
const consoleEmail = { name: 'console', send: async () => {} };
const sms = { name: 'console', available: false, send: async () => {} };
const lastCode = () => /(\d{6})/.exec(sent.at(-1).text)[1];

before(async () => {
  await dbReady;
  repo = createIdentityRepo(db);
  patient = await db.get(`INSERT INTO patients (first_name, last_name, phone, email, password_hash) VALUES ('Ama','Mensah','+233241112222','ama@example.com','x') RETURNING *`);
});
after(() => closeDb());

const codes = (over = {}) => createCodeService({ repo, email, sms, config: { isProd: false, exposeDevOtp: true, ...over }, bus: createEventBus() });
const issue = (svc, destination = 'ama@example.com') => svc.issue({ accountType: 'patient', accountId: patient.id, channel: 'email', destination, purpose: 'verify_email' });

test('codes: expire, single-use, five wrong tries, newer cancels older', async () => {
  const svc = codes();
  const r = await issue(svc);
  assert.equal(r.sentTo, 'a***@example.com');
  assert.equal(r.devOtp, lastCode());
  const first = lastCode();
  await issue(svc);
  const second = lastCode();
  if (first !== second) await assert.rejects(svc.consume({ destination: 'ama@example.com', purpose: 'verify_email', code: first }), /expired|Incorrect/);
  await svc.consume({ destination: 'ama@example.com', purpose: 'verify_email', code: second });
  await assert.rejects(svc.consume({ destination: 'ama@example.com', purpose: 'verify_email', code: second }), /Code expired/);

  await issue(svc, 'wrong@example.com');
  for (let i = 0; i < 5; i++) await assert.rejects(svc.consume({ destination: 'wrong@example.com', purpose: 'verify_email', code: '000000' === lastCode() ? '111111' : '000000' }), /Incorrect code/);
  await assert.rejects(svc.consume({ destination: 'wrong@example.com', purpose: 'verify_email', code: lastCode() }), /Too many wrong attempts/);

  await issue(svc, 'old@example.com');
  await db.run(`UPDATE verification_codes SET expires_at = now() - interval '1 minute' WHERE destination = 'old@example.com'`);
  await assert.rejects(svc.consume({ destination: 'old@example.com', purpose: 'verify_email', code: lastCode() }), /Code expired/);
});

test('codes: never returns devOtp in production', async () => {
  const r = await issue(codes({ isProd: true, exposeDevOtp: true }), 'prod@example.com');
  assert.equal(r.devOtp, undefined);
  assert.ok(!JSON.stringify(r).includes(lastCode()));
});

test('codes: 503 when no sender in production', async () => {
  const svc = createCodeService({ repo, email: consoleEmail, sms, config: { isProd: true, exposeDevOtp: false }, bus: createEventBus() });
  await assert.rejects(issue(svc, 'nosender@example.com'), (e) => e.status === 503 && /temporarily unavailable/.test(e.message));
});

test('codes: sixth code within an hour is refused', async () => {
  const svc = codes();
  for (let i = 0; i < 5; i++) await issue(svc, 'many@example.com');
  await assert.rejects(issue(svc, 'many@example.com'), (e) => e.status === 429);
});

test('password policy', () => {
  assert.equal(checkPasswordPolicy('abc12345', {}), null);
  assert.match(checkPasswordPolicy('password1', {}), /common/);
  assert.match(checkPasswordPolicy('short1', {}), /8 characters/);
  assert.match(checkPasswordPolicy('abcdefgh', {}), /letter and a number/);
  assert.match(checkPasswordPolicy('0241234567a', { phone: '+233241234567' }), /phone/);
  assert.match(checkPasswordPolicy('amaserwaa99', { email: 'amaserwaa@example.com' }), /email/);
});

test('lockout after five failures, reset by success', async () => {
  const lock = createLockout({ repo, bus: createEventBus() });
  let row = await repo.getAccount('patient', patient.id);
  for (let i = 0; i < 4; i++) { await lock.recordFailure('patient', row); row = await repo.getAccount('patient', patient.id); }
  assert.equal(lock.isLocked(row), false);
  const r = await lock.recordFailure('patient', row);
  assert.equal(r.lockedNow, true);
  row = await repo.getAccount('patient', patient.id);
  assert.equal(lock.isLocked(row), true);
  await lock.recordSuccess('patient', row);
  row = await repo.getAccount('patient', patient.id);
  assert.equal(lock.isLocked(row), false);
  assert.equal(row.failed_logins, 0);
});

test('sessions: revoked and sid-less tokens rejected', async () => {
  const s = createSessions({ repo, config, bus: createEventBus() });
  const { token, sessionId } = await s.start({ accountType: 'patient', accountId: patient.id, device: 'test', ip: '1.2.3.4' });
  const v = await s.verify(token);
  assert.deepEqual([v.role, v.id, v.sid], ['patient', patient.id, sessionId]);
  const jwt = (await import('jsonwebtoken')).default;
  const old = jwt.sign({ role: 'patient' }, config.jwtSecret, { subject: String(patient.id) });
  await assert.rejects(s.verify(old), (e) => e.status === 401 && /Session expired/.test(e.message));
  const second = await s.start({ accountType: 'patient', accountId: patient.id, device: 'phone 2' });
  assert.equal((await s.list('patient', patient.id)).length >= 2, true);
  await s.revokeAll('patient', patient.id, { except: sessionId });
  await assert.rejects(s.verify(second.token), (e) => e.status === 401);
  await s.verify(token);
  await s.revoke('patient', patient.id, sessionId);
  await assert.rejects(s.verify(token), (e) => e.status === 401);
});

test('totp: setup, verify, backup code once, challenge single use and dies after five wrong codes', async () => {
  const t = createTotp({ repo, config, bus: createEventBus() });
  const account = await repo.getAccount('patient', patient.id);
  const setup = await t.beginSetup('patient', account);
  assert.match(setup.otpauthUrl, /^otpauth:\/\/totp\//);
  assert.match(setup.qrPng, /^data:image\/png;base64,/);
  // Each authenticator code works once, so use the codes for consecutive 30-second steps.
  const at = (steps) => new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setup.secret), period: 30, digits: 6 }).generate({ timestamp: Date.now() + steps * 30_000 });
  const gen = () => at(1);
  await assert.rejects(t.confirmSetup('patient', patient.id, '000000'), /Incorrect code/);
  const { backupCodes } = await t.confirmSetup('patient', patient.id, at(-1));
  assert.equal(backupCodes.length, 10);
  const acc = await repo.getAccount('patient', patient.id);
  assert.equal(acc.totp_enabled, 1);
  assert.ok(!acc.totp_secret_enc.includes(setup.secret));
  assert.equal(await t.verifyCode('patient', acc, at(0)), true);
  assert.equal(await t.verifyCode('patient', acc, backupCodes[0]), true);
  assert.equal(await t.verifyCode('patient', await repo.getAccount('patient', patient.id), backupCodes[0]), false, 'backup code works once');

  const ch = await t.createChallenge({ accountType: 'patient', accountId: patient.id, device: 'd', ip: 'i' });
  const done = await t.completeChallenge(ch, gen());
  assert.equal(done.accountId, patient.id);
  await assert.rejects(t.completeChallenge(ch, gen()), (e) => e.status === 401, 'challenge single use');
  const ch2 = await t.createChallenge({ accountType: 'patient', accountId: patient.id });
  for (let i = 0; i < 5; i++) await assert.rejects(t.completeChallenge(ch2, '000000'), /Incorrect code/);
  await assert.rejects(t.completeChallenge(ch2, gen()), (e) => e.status === 401 && /sign in again/.test(e.message));

  await t.disable('patient', patient.id);
  assert.equal((await repo.getAccount('patient', patient.id)).totp_enabled, 0);
});

test('totp: an authenticator code works only once (RFC 6238 replay protection)', async () => {
  const t = createTotp({ repo, config, bus: createEventBus() });
  const setup = await t.beginSetup('patient', await repo.getAccount('patient', patient.id));
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setup.secret), period: 30, digits: 6 });
  const at = (steps) => totp.generate({ timestamp: Date.now() + steps * 30_000 });
  await t.confirmSetup('patient', patient.id, at(-1));
  const now = at(0);
  const ch = await t.createChallenge({ accountType: 'patient', accountId: patient.id });
  await t.completeChallenge(ch, now);
  const ch2 = await t.createChallenge({ accountType: 'patient', accountId: patient.id });
  await assert.rejects(t.completeChallenge(ch2, now), (e) => e.status === 401 && /already used/.test(e.message), 'same code twice');
  await assert.rejects(t.completeChallenge(ch2, at(-1)), (e) => e.status === 401, 'an older code after a newer one');
  assert.equal((await t.completeChallenge(ch2, at(1))).accountId, patient.id, 'the next code works');
  await t.disable('patient', patient.id);
});
