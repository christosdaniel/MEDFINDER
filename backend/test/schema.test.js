// Phase-1 schema: identity, sessions, 2FA, private files, consent, audit actors.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
const { db, dbReady, closeDb } = await import('../src/db.js');
const { SCHEMA } = await import('../src/schema.js');
after(() => closeDb());

const cols = async (table) => (await db.all(`SELECT column_name FROM information_schema.columns WHERE table_name = ?`, table)).map((r) => r.column_name);

test('schema has the phase-1 tables and columns', async () => {
  await dbReady;
  const want = {
    verification_codes: ['account_type', 'account_id', 'channel', 'destination', 'purpose', 'code_hash', 'expires_at', 'attempts', 'used', 'created_at'],
    sessions: ['id', 'account_type', 'account_id', 'device', 'ip', 'created_at', 'last_seen_at', 'expires_at', 'revoked_at'],
    login_challenges: ['id', 'account_type', 'account_id', 'device', 'ip', 'attempts', 'used', 'expires_at', 'created_at'],
    private_files: ['id', 'kind', 'owner_type', 'owner_id', 'mime', 'size', 'key_id', 'iv', 'auth_tag', 'ciphertext', 'created_at', 'deleted_at'],
    audit_log: ['actor_type', 'actor_id', 'ip'],
  };
  const security = ['email_verified', 'failed_logins', 'first_failed_at', 'locked_until', 'totp_secret_enc', 'totp_enabled', 'backup_codes', 'password_weak'];
  for (const t of ['patients', 'pharmacies', 'admins']) want[t] = [...security, ...(t === 'admins' ? [] : ['consent_version', 'consented_at'])];
  for (const [table, list] of Object.entries(want)) {
    const have = await cols(table);
    for (const c of list) assert.ok(have.includes(c), `${table}.${c} missing`);
  }
  // Safe to run again on every start.
  await db.exec(SCHEMA);
  await db.exec(SCHEMA);
  // Patient emails are unique regardless of case.
  await db.run(`INSERT INTO patients (first_name, last_name, phone, email, password_hash) VALUES ('A','B','+233200000001','Ama@Example.com','x')`);
  await assert.rejects(db.run(`INSERT INTO patients (first_name, last_name, phone, email, password_hash) VALUES ('C','D','+233200000002','ama@example.com','x')`));
});

test('demo pharmacies on a fresh database can sign in without an email code', async () => {
  await db.run(`DELETE FROM patients`); // the test above used the demo patient's email
  const { seedDemo } = await import('../src/seed.js');
  await seedDemo();
  const unverified = await db.get('SELECT COUNT(*) AS n FROM pharmacies WHERE email_verified = 0');
  assert.equal(Number(unverified.n), 0);
});
