// Account security for every role, mounted at /api/<role>/security (signed in):
// two-step login, signed-in devices, password change.
import { Router } from 'express';
import { pushRepo } from '../push/index.js';
import { bad } from '../../lib/http.js';
import { rateLimit } from '../../lib/auth.js';
import { identity } from './index.js';
import { checkPassword } from './passwords.js';
import { changePassword } from './login.js';

export function securityRoutes(role) {
  const r = Router();
  const me = (req) => identity.repo.getAccount(role, req.user.id);
  // Routes that check a password or code: slow down guessing from a stolen session.
  const guard = rateLimit({ max: 10, windowMs: 15 * 60_000 });

  r.get('/', async (req, res) => {
    const a = await me(req);
    res.json({ twoFactor: !!a.totp_enabled, emailVerified: !!a.email_verified, email: a.email ?? null,
      passwordWeak: !!a.password_weak, sessions: await identity.sessions.list(role, a.id, req.user.sid) });
  });
  r.post('/2fa/setup', async (req, res) => res.json(await identity.totp.beginSetup(role, await me(req))));
  r.post('/2fa/confirm', guard, async (req, res) => {
    const out = await identity.totp.confirmSetup(role, req.user.id, String(req.body?.code ?? ''));
    await identity.sessions.revokeAll(role, req.user.id, { except: req.user.sid });
    res.json(out);
  });
  r.post('/2fa/disable', guard, async (req, res) => {
    const a = await me(req);
    if (!(await checkPassword(req.body?.password, a.password_hash))) throw bad('Password is incorrect');
    if (!(await identity.totp.verifyCode(role, a, req.body?.code))) throw bad('Incorrect code');
    await identity.totp.disable(role, a.id);
    res.json({ ok: true });
  });
  r.delete('/sessions/:id', async (req, res) => { await identity.sessions.revoke(role, req.user.id, req.params.id); res.json({ ok: true }); });
  // Sign out on this device: the token stops working everywhere, not only on the phone.
  r.post('/logout', async (req, res) => {
    await pushRepo.removeSession(role, req.user.id, req.user.sid); // this device stops getting notifications
    await identity.sessions.revoke(role, req.user.id, req.user.sid);
    res.json({ ok: true });
  });
  r.post('/sessions/revoke-all', async (req, res) => { await identity.sessions.revokeAll(role, req.user.id, { except: req.user.sid }); res.json({ ok: true }); });
  r.post('/password', guard, async (req, res) => { await changePassword(role, req, req.body?.current, req.body?.password); res.json({ ok: true }); });
  return r;
}
