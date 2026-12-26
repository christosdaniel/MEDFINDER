// Admin accounts: removing another admin.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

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
const login = async (email, password) => (await call('POST', '/admin/auth/login', { body: { email, password } })).token;

test('an admin removes another admin with their password; the removed admin is signed out', async () => {
  admin = await login('admin@test.gh', 'Admin@12345');
  assert.equal((await call('POST', '/admin/admins', { token: admin, body: { name: 'Kwame Temp', email: 'kwame@test.gh', password: 'Kenkey2024x' } })).status, 201);
  const other = await login('kwame@test.gh', 'Kenkey2024x');
  const { admins } = await call('GET', '/admin/admins', { token: admin });
  const kwame = admins.find((a) => a.email === 'kwame@test.gh');

  // Wrong or missing password: refused, nothing removed.
  const wrong = await call('DELETE', `/admin/admins/${kwame.id}`, { token: admin, body: { password: 'not-my-password1' } });
  assert.equal(wrong.status, 403);
  assert.equal(wrong.error, 'Your password is not correct');
  assert.equal((await call('DELETE', `/admin/admins/${kwame.id}`, { token: admin, body: {} })).status, 400);
  assert.equal((await call('GET', '/admin/stats', { token: other })).status, 200);

  const ok = await call('DELETE', `/admin/admins/${kwame.id}`, { token: admin, body: { password: 'Admin@12345' } });
  assert.equal(ok.status, 200);
  assert.ok(!(await call('GET', '/admin/admins', { token: admin })).admins.some((a) => a.email === 'kwame@test.gh'));
  assert.equal((await call('GET', '/admin/stats', { token: other })).status, 401);
  assert.equal(await login('kwame@test.gh', 'Kenkey2024x'), undefined);
  await settle();
  const log = await db.get(`SELECT target FROM audit_log WHERE action = 'admin.remove' ORDER BY id DESC LIMIT 1`);
  assert.equal(log.target, 'kwame@test.gh');
});

test('an admin cannot remove themselves, and an unknown admin is not found', async () => {
  const { admins } = await call('GET', '/admin/admins', { token: admin });
  const me = admins.find((a) => a.email === 'admin@test.gh');
  const self = await call('DELETE', `/admin/admins/${me.id}`, { token: admin, body: { password: 'Admin@12345' } });
  assert.equal(self.status, 400);
  assert.equal(self.error, "You can't remove your own account. Ask another admin.");
  assert.equal((await call('DELETE', '/admin/admins/99999', { token: admin, body: { password: 'Admin@12345' } })).status, 404);
});
