// Admin sign-in (no self-service reset: another admin resets a lost password).
import { Router } from 'express';
import { rateLimit } from '../../lib/auth.js';
import { bad } from '../../lib/http.js';
import { identity } from './index.js';
import { loginWithPassword, twoFactorHandler, normEmail } from './login.js';

export function adminAuthRoutes() {
  const r = Router();
  const respond = (a, token) => ({ token, admin: { id: a.id, name: a.name, email: a.email, twoFactor: !!a.totp_enabled } });
  r.post('/login', rateLimit({ max: 10 }), async (req, res) => {
    if (!req.body?.email || !req.body?.password) throw bad('Enter your email and password');
    const row = await identity.repo.findByEmail('admin', normEmail(req.body.email));
    res.json(await loginWithPassword({ type: 'admin', row, password: req.body.password, req, wrong: 'Wrong email or password', respond }));
  });
  r.post('/2fa', rateLimit({ max: 15 }), twoFactorHandler('admin', respond));
  return r;
}
