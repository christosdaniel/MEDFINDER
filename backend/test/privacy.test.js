// Privacy: data export, deletion, retention, consent and AI test-mode notice.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
process.env.PHOTO_LOOKUP = 'off';
process.env.GEMINI_API_KEY = 'test-key';
delete process.env.AI_NO_TRAINING;
process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { createApp } = await import('../src/app.js');
const { db, dbReady, closeDb } = await import('../src/db.js');
const { config } = await import('../src/config.js');
const { identity } = await import('../src/modules/identity/index.js');
const { hashPassword } = await import('../src/modules/identity/passwords.js');
const { files } = await import('../src/modules/files/index.js');
const { runRetention } = await import('../src/modules/privacy/retention.js');
const { POLICY_VERSION } = await import('../src/modules/privacy/policy-version.js');

let server, base, ama, kofi, tAma;
before(async () => {
  await dbReady;
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  const mk = async (first, phone, email) => (await db.get(`INSERT INTO patients (first_name, last_name, phone, email, password_hash, email_verified, consent_version, consented_at)
    VALUES (?, 'Test', ?, ?, ?, 1, ?, now()) RETURNING id`, first, phone, email, await hashPassword('Secret123'), POLICY_VERSION)).id;
  ama = await mk('Ama', '+233241110000', 'ama@x.gh');
  kofi = await mk('Kofi', '+233241110001', 'kofi@x.gh');
  for (const [id, q] of [[ama, 'paracetamol'], [kofi, 'kofi-only-search']]) await db.run('INSERT INTO recent_searches (patient_id, query) VALUES (?, ?)', id, q);
  await db.run(`INSERT INTO patient_addresses (patient_id, label, address) VALUES (?, 'Home', '12 Osu St')`, ama);
  tAma = (await identity.sessions.start({ accountType: 'patient', accountId: ama, device: 'Test phone' })).token;
});
after(async () => { server.close(); await closeDb(); });
async function call(method, url, { token, body } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(base + url, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, headers: res.headers, ...(await res.json().catch(() => ({}))) };
}

test("export contains the patient's own data only", async () => {
  const r = await call('GET', '/patient/privacy/export', { token: tAma });
  assert.equal(r.status, 200, r.error);
  assert.match(r.headers.get('content-disposition'), /attachment; filename="medfinder-data-\d{4}-\d{2}-\d{2}\.json"/);
  for (const k of ['exportedAt', 'profile', 'addresses', 'orders', 'favorites', 'restockAlerts', 'recentSearches', 'sessions']) assert.ok(k in r, k);
  assert.equal(r.profile.email, 'ama@x.gh');
  assert.equal(r.addresses[0].address, '12 Osu St');
  assert.deepEqual(r.recentSearches.map((s) => s.query), ['paracetamol']);
  const raw = JSON.stringify(r);
  for (const leak of ['kofi', 'password_hash', 'totp', 'backup']) assert.ok(!raw.toLowerCase().includes(leak), leak);
});

test('deleting an account removes private files, sessions and personal fields', async () => {
  const f = await files.store({ kind: 'prescription', ownerType: 'patient', ownerId: ama, file: { buffer: Buffer.from('%PDF-1.4 rx'), mimetype: 'application/pdf', size: 11 } });
  const wrong = await call('DELETE', '/patient/me', { token: tAma, body: { password: 'nope' } });
  assert.equal(wrong.status, 400);
  const r = await call('DELETE', '/patient/me', { token: tAma, body: { password: 'Secret123' } });
  assert.equal(r.status, 200, r.error);
  const p = await db.get('SELECT first_name, email, phone, totp_secret_enc FROM patients WHERE id = ?', ama);
  assert.equal(p.first_name, 'Deleted');
  assert.equal(p.email, null);
  assert.match(p.phone, /^deleted-/);
  const file = await db.get('SELECT deleted_at, length(ciphertext) AS n FROM private_files WHERE id = ?', f.id);
  assert.ok(file.deleted_at);
  assert.equal(Number(file.n), 0);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM sessions WHERE account_type = ? AND account_id = ? AND revoked_at IS NULL', 'patient', ama)).n), 0);
  for (const t of ['patient_addresses', 'recent_searches']) assert.equal(Number((await db.get(`SELECT COUNT(*) AS n FROM ${t} WHERE patient_id = ?`, ama)).n), 0, t);
  assert.equal((await call('GET', '/patient/me', { token: tAma })).status, 401);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM recent_searches WHERE patient_id = ?', kofi)).n), 1, "other patients' data untouched");
});

test('retention removes old codes and sessions, keeps recent audit', async () => {
  await db.run(`INSERT INTO verification_codes (account_type, channel, destination, purpose, code_hash, expires_at, created_at) VALUES
    ('patient','email','old@x.gh','verify_email','h', now() - interval '2 days', now() - interval '2 days'),
    ('patient','email','new@x.gh','verify_email','h', now() + interval '5 minutes', now())`);
  await db.run(`INSERT INTO sessions (id, account_type, account_id, expires_at, revoked_at) VALUES
    ('s-old','patient',?, now(), now() - interval '31 days'), ('s-expired','patient',?, now() - interval '31 days', NULL), ('s-live','patient',?, now() + interval '1 day', NULL)`, kofi, kofi, kofi);
  await db.run(`INSERT INTO login_challenges (id, account_type, account_id, expires_at) VALUES ('c-old','patient',?, now() - interval '2 days')`, kofi);
  await db.run(`INSERT INTO audit_log (action, created_at) VALUES ('old.event', now() - interval '13 months'), ('recent.event', now() - interval '11 months')`);
  await runRetention(db);
  assert.deepEqual((await db.all(`SELECT destination FROM verification_codes WHERE destination IN ('old@x.gh','new@x.gh')`)).map((r) => r.destination), ['new@x.gh']);
  assert.deepEqual((await db.all(`SELECT id FROM sessions WHERE id LIKE 's-%' ORDER BY id`)).map((r) => r.id), ['s-live']);
  assert.equal(Number((await db.get(`SELECT COUNT(*) AS n FROM login_challenges WHERE id = 'c-old'`)).n), 0);
  assert.deepEqual((await db.all(`SELECT action FROM audit_log WHERE action LIKE '%.event'`)).map((r) => r.action), ['recent.event']);
});

test('config reports aiTestMode until AI_NO_TRAINING is set', async () => {
  const r = await call('GET', '/config');
  assert.equal(r.aiTestMode, true);
  assert.equal(r.policyVersion, POLICY_VERSION);
  assert.match(r.privacyUrl, /privacy\.html$/);
  assert.match(r.termsUrl, /terms\.html$/);
  config.aiNoTraining = true;
  assert.equal((await call('GET', '/config')).aiTestMode, false);
  config.aiNoTraining = false;
});

test('consentNeeded after the policy version changes', async () => {
  const t = (await identity.sessions.start({ accountType: 'patient', accountId: kofi })).token;
  assert.equal((await call('GET', '/patient/me', { token: t })).patient.consentNeeded, false);
  await db.run(`UPDATE patients SET consent_version = '2020-01-01' WHERE id = ?`, kofi);
  assert.equal((await call('GET', '/patient/me', { token: t })).patient.consentNeeded, true);
  const bad = await call('POST', '/patient/privacy/accept', { token: t, body: { version: '1999-01-01' } });
  assert.equal(bad.status, 400);
  const ok = await call('POST', '/patient/privacy/accept', { token: t, body: { version: POLICY_VERSION } });
  assert.equal(ok.status, 200, ok.error);
  assert.equal((await call('GET', '/patient/me', { token: t })).patient.consentNeeded, false);
});
