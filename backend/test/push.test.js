// Notifications on the device: who gets them, what the lock screen shows, and that sending never blocks.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
delete process.env.FIREBASE_SERVICE_ACCOUNT;
process.env.ADMIN_EMAIL = 'admin@test.gh';
process.env.ADMIN_PASSWORD = 'Admin@12345';
process.env.PHOTO_LOOKUP = 'off';
process.env.RATE_LIMIT_DISABLED = '1';
process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { createApp } = await import('../src/app.js');
const { ensureAdmin } = await import('../src/seed.js');
const { db, dbReady, closeDb } = await import('../src/db.js');
const { hashPassword } = await import('../src/lib/auth.js');
const { notify } = await import('../src/lib/notify.js');
const { POLICY_VERSION } = await import('../src/modules/privacy/policy-version.js');
const { lockScreenText, channelFor } = await import('../src/modules/push/push.service.js');
const { push, pushRepo, setPushSenders, resetPushSenders, webPublicKey } = await import('../src/modules/push/index.js');
const { createFcmSender } = await import('../src/modules/push/senders.js');

let server, base, ama, kofi;
before(async () => {
  await dbReady; await ensureAdmin();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  const mk = async (first, phone, email) => (await db.get(`INSERT INTO patients (first_name, last_name, phone, email, password_hash, email_verified, consent_version, consented_at)
    VALUES (?, 'Test', ?, ?, ?, 1, ?, now()) RETURNING id`, first, phone, email, await hashPassword('Secret123'), POLICY_VERSION)).id;
  ama = await mk('Ama', '+233241110000', 'ama@x.gh');
  kofi = await mk('Kofi', '+233241110001', 'kofi@x.gh');
});
after(async () => { resetPushSenders(); server.close(); await closeDb(); });

/** A sender that records what it was asked to send; `answer(device)` decides the result. */
const recorder = (answer = () => 'ok') => { const sent = []; return { sent, send: async (d, p) => { sent.push({ d, p }); return answer(d); } }; };
const webDevice = (accountId, n) => pushRepo.add({ accountType: 'patient', accountId, kind: 'web', token: `https://push.example.com/${n}`, p256dh: 'p', auth: 'a', platform: 'web', sessionId: `s-${n}` });
const fcmDevice = (accountId, n) => pushRepo.add({ accountType: 'patient', accountId, kind: 'fcm', token: `fcm-token-${n}-xxxxxxxx`, platform: 'android', sessionId: `s-${n}` });

test('lockScreenText hides prescription and insurance details', () => {
  assert.deepEqual(lockScreenText({ type: 'prescription_rejected', title: 'Order MF-1001 declined', body: 'Adom: wrong dose', data: { code: 'MF-1001' } }),
    { title: 'Update on order MF-1001', body: "Open MedFinder to see the pharmacist's note." });
  assert.deepEqual(lockScreenText({ type: 'prescription_checked', title: 'Prescription approved for MF-AB12C34', body: 'x' }),
    { title: 'Update on order MF-AB12C34', body: "Open MedFinder to see the pharmacist's note." });
  assert.deepEqual(lockScreenText({ type: 'prescription_checked', title: 'Prescription approved', body: 'x' }).title, 'Update on your order');
  assert.deepEqual(lockScreenText({ type: 'insurance', title: 'Insurance card not accepted', body: 'Photo is unclear' }),
    { title: 'Insurance card update', body: 'Open MedFinder to see the result.' });
  assert.deepEqual(lockScreenText({ type: 'new_order', title: 'New order MF-1', body: '2 items' }), { title: 'New order MF-1', body: '2 items' });
});

test('channelFor puts order news on the Orders channel', () => {
  for (const t of ['order', 'refund', 'new_order', 'order_cancelled', 'low_stock']) assert.equal(channelFor(t), 'orders');
  for (const t of ['welcome', 'insurance', 'restock', 'announcement']) assert.equal(channelFor(t), 'updates');
});

test('send goes to every device of the recipient through its sender', async () => {
  const fcm = recorder(); const web = recorder();
  setPushSenders({ fcm, web });
  await fcmDevice(ama, 1); await webDevice(ama, 1); await webDevice(kofi, 2);
  const r = await push.send('patient', ama, { type: 'order', title: 'Order MF-9 accepted', body: 'Ready soon', data: { orderId: 9 } });
  assert.equal(r.sent, 2);
  assert.equal(fcm.sent.length, 1); assert.equal(web.sent.length, 1);
  assert.equal(fcm.sent[0].p.channel, 'orders');
  assert.equal(fcm.sent[0].p.title, 'Order MF-9 accepted');
  assert.equal(fcm.sent[0].p.data.orderId, '9');
  assert.equal(fcm.sent[0].p.data.type, 'order');
  assert.equal(web.sent[0].d.token, 'https://push.example.com/1');
});

test('a gone device is removed, an error keeps it', async () => {
  await pushRepo.removeAll('patient', kofi);
  await webDevice(kofi, 'gone'); await webDevice(kofi, 'flaky');
  setPushSenders({ fcm: null, web: recorder((d) => (d.token.endsWith('gone') ? 'gone' : 'error')) });
  const r = await push.send('patient', kofi, { type: 'welcome', title: 'Hi', body: 'x' });
  assert.equal(r.removed, 1);
  assert.deepEqual((await pushRepo.list('patient', kofi)).map((d) => d.token), ['https://push.example.com/flaky']);
});

test('no Firebase: phone devices are skipped, the browser still gets it', async () => {
  const web = recorder();
  setPushSenders({ fcm: null, web });
  const r = await push.send('patient', ama, { type: 'order', title: 'T', body: 'B' });
  assert.equal(r.sent, 1);
  assert.equal(web.sent.length, 1);
  assert.equal((await pushRepo.list('patient', ama)).length, 2); // the phone is kept for when Firebase is set up
});

test('notify() does not wait for a sender that never answers', async () => {
  setPushSenders({ fcm: null, web: { send: () => new Promise(() => {}) } });
  const t0 = Date.now();
  await notify('patient', ama, 'order', 'Hang test', 'B');
  assert.ok(Date.now() - t0 < 500);
  assert.ok(await db.get(`SELECT id FROM notifications WHERE title = 'Hang test'`));
});

test('browser keys are made once, reused, and stored encrypted', async () => {
  const a = await webPublicKey(); const b = await webPublicKey();
  assert.equal(a, b);
  assert.ok(a.length > 40);
  const enc = await db.get(`SELECT value FROM settings WHERE key = 'push_vapid_private_enc'`);
  assert.ok(enc?.value);
  assert.equal((await db.get(`SELECT value FROM settings WHERE key = 'push_vapid_public'`)).value, a);
  assert.ok(!enc.value.includes(a));
});

test('fcm sender builds an HTTP v1 request and maps UNREGISTERED to gone', async () => {
  const calls = [];
  let reply = { status: 200, body: { name: 'projects/mf/messages/1' } };
  const fetch = async (url, init) => { calls.push({ url, init }); return { ok: reply.status < 300, status: reply.status, json: async () => reply.body, text: async () => JSON.stringify(reply.body) }; };
  const fcm = createFcmSender({ serviceAccount: { project_id: 'mf-test', client_email: 'x@y', private_key: 'k' }, fetch, getAccessToken: async () => 'tok' });
  const device = { token: 'fcm-abc', kind: 'fcm' };
  assert.equal(await fcm.send(device, { title: 'T', body: 'B', channel: 'orders', data: { orderId: '7', type: 'order' } }), 'ok');
  assert.equal(calls[0].url, 'https://fcm.googleapis.com/v1/projects/mf-test/messages:send');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok');
  const msg = JSON.parse(calls[0].init.body).message;
  assert.equal(msg.token, 'fcm-abc');
  assert.equal(msg.android.notification.channel_id, 'orders');
  assert.equal(msg.notification.title, 'T');
  assert.ok(Object.values(msg.data).every((v) => typeof v === 'string'));
  reply = { status: 404, body: { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } } };
  assert.equal(await fcm.send(device, { title: 'T', body: 'B', channel: 'orders', data: {} }), 'gone');
  reply = { status: 500, body: { error: { status: 'INTERNAL' } } };
  assert.equal(await fcm.send(device, { title: 'T', body: 'B', channel: 'orders', data: {} }), 'error');
});
