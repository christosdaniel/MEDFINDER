// Core building blocks: encryption, event bus, production config rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';

process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { encrypt, decrypt, hasDataKey, randomToken, sha256 } = await import('../src/core/crypto.js');
const { createEventBus } = await import('../src/core/events.js');

test('crypto round-trips and detects tampering', () => {
  assert.equal(hasDataKey(), true);
  const plain = Buffer.from('prescription: amoxicillin 500mg');
  const box = encrypt(plain);
  assert.ok(!box.data.includes(plain));
  assert.deepEqual(decrypt(box), plain);
  const badData = Buffer.from(box.data); badData[0] ^= 1;
  assert.throws(() => decrypt({ ...box, data: badData }));
  const badTag = Buffer.from(box.tag); badTag[0] ^= 1;
  assert.throws(() => decrypt({ ...box, tag: badTag }));
  assert.match(randomToken(), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(sha256('abc').length, 64);
});

test('event bus delivers to every subscriber and isolates failures', async () => {
  const bus = createEventBus();
  const seen = [];
  bus.on('x', () => { throw new Error('boom'); });
  bus.on('x', (p) => { seen.push(p.n); });
  await bus.emit('x', { n: 1 });
  assert.deepEqual(seen, [1]);
});

const evalConfig = (env) => execFileSync(process.execPath, ['--input-type=module', '-e',
  "const { config } = await import('./src/config.js'); console.log(JSON.stringify({ exposeDevOtp: config.exposeDevOtp }))"],
  { cwd: new URL('..', import.meta.url).pathname, env: { PATH: process.env.PATH, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

test('exposeDevOtp is false in production', () => {
  const out = JSON.parse(evalConfig({ NODE_ENV: 'production', EXPOSE_DEV_OTP: 'true', JWT_SECRET: 'x'.repeat(40), CORS_ORIGINS: 'https://example.org' }));
  assert.equal(out.exposeDevOtp, false);
});

test('production refuses a short JWT secret or a wildcard CORS origin', () => {
  assert.throws(() => evalConfig({ NODE_ENV: 'production', JWT_SECRET: 'short', CORS_ORIGINS: 'https://example.org' }), /JWT_SECRET/);
  assert.throws(() => evalConfig({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), CORS_ORIGINS: '*' }), /CORS_ORIGINS/);
});

test('DATA_ENCRYPTION_KEY: base64 32-byte keys are used as-is; other long random strings are accepted', async () => {
  const { parseDataKey } = await import('../src/config.js');
  const crypto = await import('node:crypto');
  const raw = crypto.randomBytes(32);
  assert.deepEqual(parseDataKey(raw.toString('base64')), raw, 'standard key unchanged (existing data stays readable)');
  const generated = 'kR7vQ2xLpZ9mW4tN8yB3cF6hJ1sD5gA0eU' + 'x'.repeat(10); // e.g. a value from Render's Generate button
  const k = parseDataKey(generated);
  assert.equal(k.length, 32);
  assert.deepEqual(parseDataKey(generated), k, 'same input, same key');
  assert.equal(parseDataKey(''), null);
  assert.throws(() => parseDataKey('short'), /at least 32 characters/);
});
