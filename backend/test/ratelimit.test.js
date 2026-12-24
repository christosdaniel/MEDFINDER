// Signed-in routes that check a password or code are rate limited, so a stolen
// session can't be used to guess the password at full speed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
delete process.env.RATE_LIMIT_DISABLED;
process.env.PHOTO_LOOKUP = 'off';

const { createApp } = await import('../src/app.js');
const { db, dbReady, closeDb } = await import('../src/db.js');
const { identity } = await import('../src/modules/identity/index.js');
const { hashPassword } = await import('../src/modules/identity/passwords.js');

let server, base, token;
before(async () => {
  await dbReady;
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  const id = (await db.get(`INSERT INTO patients (first_name, last_name, phone, email, password_hash, email_verified) VALUES ('R','L','+233209990000','rl@x.gh', ?, 1) RETURNING id`, await hashPassword('Correct123'))).id;
  token = (await identity.sessions.start({ accountType: 'patient', accountId: id })).token;
});
after(async () => { server.close(); await closeDb(); });

const post = (url, body, method = 'POST') => fetch(base + url, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }).then((r) => r.status);

for (const [url, body, method] of [
  ['/patient/security/password', { current: 'guess', password: 'Newpass123' }],
  ['/patient/me/password', { currentPassword: 'guess', newPassword: 'Newpass123' }],
  ['/patient/security/2fa/disable', { password: 'guess', code: '123456' }],
  ['/patient/me', { password: 'guess' }, 'DELETE'],
]) {
  test(`${method || 'POST'} ${url} stops guessing after 10 tries`, async () => {
    const statuses = [];
    for (let i = 0; i < 11; i++) statuses.push(await post(url, body, method));
    assert.ok(statuses.slice(0, 10).every((s) => s === 400), statuses.join(','));
    assert.equal(statuses[10], 429);
  });
}
