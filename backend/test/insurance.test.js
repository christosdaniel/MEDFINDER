// Health insurance cards: one per patient, checked by admins, private to the patient and admins.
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
const { insurance } = await import('../src/modules/insurance/index.js');
const { todayUtc } = await import('../src/modules/pricing/index.js');

let base, server, png;
const S = {};
const token = async (type, id) => (await identity.sessions.start({ accountType: type, accountId: id })).token;
const addDays = (n) => new Date(Date.parse(todayUtc() + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const call = async (method, path, body, tok) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const addCard = async (tok, fields, { front = true, back = false } = {}) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  if (front) fd.append('front', new Blob([png], { type: 'image/png' }), 'front.png');
  if (back) fd.append('back', new Blob([png], { type: 'image/png' }), 'back.png');
  const res = await fetch(base + '/patient/insurance', { method: 'POST', headers: { Authorization: `Bearer ${tok}` }, body: fd });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const GOOD = () => ({ insurer: 'NHIS', memberNumber: '12345678', expiresOn: addDays(200) });
const mkPatient = async (phone) => (await db.get(`INSERT INTO patients (first_name, last_name, phone, email, password_hash, email_verified) VALUES ('Ama','Owusu',?, ?, ?, 1) RETURNING id`,
  phone, `${phone.slice(-6)}@x.gh`, await hashPassword('Sunrise2024x'))).id;

before(async () => {
  await dbReady;
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  png = await sharp({ create: { width: 40, height: 25, channels: 3, background: '#2a7' } }).png().toBuffer();
  S.p1 = await mkPatient('+233209100001'); S.t1 = await token('patient', S.p1);
  S.p2 = await mkPatient('+233209100002'); S.t2 = await token('patient', S.p2);
  S.admin = (await db.get(`INSERT INTO admins (name, email, password_hash) VALUES ('A','ins@x.gh','x') RETURNING id`)).id; S.ta = await token('admin', S.admin);
  S.ph = (await db.get(`INSERT INTO pharmacies (name, owner_name, email, phone, password_hash, license_number, address, area, city, lat, lng, approval_status, subscription_status, email_verified)
    VALUES ('Ins Pharmacy', 'O', 'insph@x.gh', '+233244000222', 'x', 'PC/I1', 'addr', 'Osu', 'Accra', 5.56, -0.18, 'approved', 'active', 1) RETURNING id`)).id;
  S.tp = await token('pharmacy', S.ph);
});
after(async () => { server.close(); await closeDb(); });

test('adds a card and reads it back', async () => {
  const r = await addCard(S.t1, GOOD(), { back: true });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const g = await call('GET', '/patient/insurance', null, S.t1);
  assert.equal(g.body.card.status, 'pending'); assert.equal(g.body.card.memberNumber, '12345678'); assert.equal(g.body.card.insurer, 'NHIS');
  assert.ok(g.body.card.frontFileId && g.body.card.backFileId);
  const row = await db.get('SELECT member_no_enc FROM insurance_cards WHERE patient_id = ?', S.p1);
  assert.notEqual(row.member_no_enc, '12345678'); assert.ok(!row.member_no_enc.includes('12345678'));
  assert.equal(await insurance.isInsured(S.p1), false);
  assert.equal(await insurance.isInsured(null), false);
});

test('validation', async () => {
  let r = await addCard(S.t2, { ...GOOD(), insurer: 'Foo' }); assert.equal(r.status, 400);
  r = await addCard(S.t2, { ...GOOD(), insurer: 'Other' }); assert.equal(r.status, 400);
  r = await addCard(S.t2, { ...GOOD(), memberNumber: '!!' }); assert.equal(r.status, 400);
  r = await addCard(S.t2, { ...GOOD(), expiresOn: addDays(-1) }); assert.equal(r.status, 400); assert.equal(r.body.error, 'That card has expired. Check the expiry date.');
  r = await addCard(S.t2, GOOD(), { front: false }); assert.equal(r.status, 400); assert.equal(r.body.error, 'Add a photo of the front of the card');
  r = await addCard(S.t2, { ...GOOD(), insurer: 'Other', insurerOther: 'Star Assurance' }); assert.equal(r.status, 201);
  assert.equal((await call('GET', '/patient/insurance', null, S.t2)).body.card.insurer, 'Star Assurance');
});

const cardId = async (pid) => (await db.get('SELECT id FROM insurance_cards WHERE patient_id = ?', pid)).id;

test('admin lists pending, oldest first, and approves', async () => {
  const l = await call('GET', '/admin/insurance?status=pending', null, S.ta);
  assert.deepEqual(l.body.cards.map((c) => c.patient.id), [S.p1, S.p2]);
  assert.equal(l.body.cards[0].memberNumber, '12345678');
  const r = await call('POST', `/admin/insurance/${await cardId(S.p1)}/decision`, { decision: 'approve' }, S.ta);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await call('GET', '/patient/insurance', null, S.t1)).body.card.status, 'verified');
  assert.equal(await insurance.isInsured(S.p1), true);
  const n = await db.get(`SELECT * FROM notifications WHERE recipient_type = 'patient' AND recipient_id = ? AND title = 'Insurance card verified'`, S.p1);
  assert.ok(n);
  const pats = (await call('GET', '/admin/patients', null, S.ta)).body.patients;
  assert.equal(pats.find((p) => p.id === S.p1).insurance, 'verified');
  assert.ok(await db.get(`SELECT 1 FROM audit_log WHERE action = 'insurance.approved'`));
});

test('admin rejects needs a reason', async () => {
  const id = await cardId(S.p2);
  let r = await call('POST', `/admin/insurance/${id}/decision`, { decision: 'reject' }, S.ta); assert.equal(r.status, 400);
  r = await call('POST', `/admin/insurance/${id}/decision`, { decision: 'reject', reason: 'Photo is unclear' }, S.ta); assert.equal(r.status, 200);
  const c = (await call('GET', '/patient/insurance', null, S.t2)).body.card;
  assert.equal(c.status, 'rejected'); assert.equal(c.reason, 'Photo is unclear');
  assert.ok(await db.get(`SELECT 1 FROM notifications WHERE recipient_id = ? AND title = 'Insurance card not accepted' AND body = 'Photo is unclear'`, S.p2));
});

test('a verified card can be revoked', async () => {
  const id = await cardId(S.p1);
  await call('POST', `/admin/insurance/${id}/decision`, { decision: 'reject', reason: 'Details don\'t match the card' }, S.ta);
  assert.equal(await insurance.isInsured(S.p1), false);
  await call('POST', `/admin/insurance/${id}/decision`, { decision: 'approve' }, S.ta);
  assert.equal(await insurance.isInsured(S.p1), true);
});

test('expired shows as expired', async () => {
  const id = await cardId(S.p1);
  await db.run('UPDATE insurance_cards SET expires_on = ? WHERE id = ?', addDays(-1), id);
  assert.equal((await call('GET', '/patient/insurance', null, S.t1)).body.card.status, 'expired');
  assert.equal(await insurance.isInsured(S.p1), false);
  await db.run(`UPDATE insurance_cards SET status = 'pending' WHERE id = ?`, id);
  const r = await call('POST', `/admin/insurance/${id}/decision`, { decision: 'approve' }, S.ta);
  assert.equal(r.status, 400); assert.equal(r.body.error, 'This card has expired');
});

test('re-adding replaces the card', async () => {
  const old = (await call('GET', '/patient/insurance', null, S.t2)).body.card;
  const r = await addCard(S.t2, GOOD()); assert.equal(r.status, 201);
  const c = (await call('GET', '/patient/insurance', null, S.t2)).body.card;
  assert.equal(c.status, 'pending'); assert.equal(c.reason, null); assert.notEqual(c.frontFileId, old.frontFileId);
  assert.equal(await db.get('SELECT 1 FROM private_files WHERE id = ? AND deleted_at IS NULL', old.frontFileId), undefined);
  assert.equal((await db.get('SELECT COUNT(*)::int AS n FROM insurance_cards WHERE patient_id = ?', S.p2)).n, 1);
});

test('pharmacy cannot open card photo', async () => {
  const c = (await call('GET', '/patient/insurance', null, S.t2)).body.card;
  const res = await fetch(`${base}/files/${c.frontFileId}`, { headers: { Authorization: `Bearer ${S.tp}` } });
  assert.ok([403, 404].includes(res.status), String(res.status));
  const own = await fetch(`${base}/files/${c.frontFileId}`, { headers: { Authorization: `Bearer ${S.t2}` } });
  assert.equal(own.status, 200);
  const adm = await fetch(`${base}/files/${c.frontFileId}`, { headers: { Authorization: `Bearer ${S.ta}` } });
  assert.equal(adm.status, 200);
});

test('export includes card without photo bytes', async () => {
  const r = await call('GET', '/patient/privacy/export', null, S.t2);
  assert.equal(r.body.insurance.insurer, 'NHIS'); assert.equal(r.body.insurance.memberNumber, '12345678');
  assert.ok(!JSON.stringify(r.body).includes('ciphertext'));
});

test('remove card deletes it and its photos', async () => {
  const c = (await call('GET', '/patient/insurance', null, S.t2)).body.card;
  const r = await call('DELETE', '/patient/insurance', null, S.t2); assert.equal(r.status, 200);
  assert.equal((await call('GET', '/patient/insurance', null, S.t2)).body.card, null);
  assert.equal(await db.get('SELECT 1 FROM private_files WHERE id = ? AND deleted_at IS NULL', c.frontFileId), undefined);
});

test('delete account removes card', async () => {
  const r = await call('DELETE', '/patient/me', { password: 'Sunrise2024x' }, S.t1);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(await db.get('SELECT 1 FROM insurance_cards WHERE patient_id = ?', S.p1), undefined);
  assert.equal(await db.get(`SELECT 1 FROM private_files WHERE owner_type = 'patient' AND owner_id = ? AND kind = 'insurance_card' AND deleted_at IS NULL`, S.p1), undefined);
});
