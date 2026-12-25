// Outside-service adapters: email and SMS behind one small interface each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { createEmailSender, codeMessage } = await import('../src/adapters/email/index.js');
const { createSmsSender } = await import('../src/adapters/sms/index.js');

const cfg = (over = {}) => ({ isProd: false, email: { provider: 'brevo', brevoKey: 'key-123', from: 'codes@example.org', smtp: {} }, sms: { provider: 'console' }, ...over });

test('brevo adapter sends the right request', async () => {
  const calls = [];
  const fetch = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 201, text: async () => '{}' }; };
  const email = createEmailSender(cfg(), { fetch });
  assert.equal(email.name, 'brevo');
  await email.send({ to: 'ama@example.com', ...codeMessage('123456') });
  assert.equal(calls[0].url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(calls[0].init.headers['api-key'], 'key-123');
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body.sender, { email: 'codes@example.org', name: 'MedFinder Ghana' });
  assert.deepEqual(body.to, [{ email: 'ama@example.com' }]);
  assert.equal(body.textContent, "Your MedFinder code is 123456. It expires in 10 minutes. If you didn't ask for this, ignore this email.");
  assert.ok(body.subject && body.htmlContent.includes('123456'));

  const failing = createEmailSender(cfg(), { fetch: async () => ({ ok: false, status: 401, text: async () => 'unauthorized' }) });
  await assert.rejects(failing.send({ to: 'a@b.co', ...codeMessage('1') }), /Email not sent/);
});

test('console adapter logs without the code in production', async () => {
  const lines = [];
  const orig = console.log; console.log = (...a) => lines.push(a.join(' '));
  try {
    const email = createEmailSender(cfg({ isProd: true, email: { provider: 'console', smtp: {} } }));
    await email.send({ to: 'ama@example.com', ...codeMessage('654321') });
    const sms = createSmsSender(cfg({ isProd: true }));
    assert.equal(sms.available, false);
  } finally { console.log = orig; }
  assert.ok(lines.some((l) => l.includes('ama@example.com')));
  assert.ok(!lines.some((l) => l.includes('654321')));
});
