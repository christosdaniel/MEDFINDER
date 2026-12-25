// Pharmacy sign-up and sign-in (email is the login). Admins hear about a new pharmacy
// only after its email is verified. Creation and profile shape are injected.
import { Router } from 'express';
import { rateLimit } from '../../lib/auth.js';
import { bad, HttpError } from '../../lib/http.js';
import { identity } from './index.js';
import { bus } from '../../core/events.js';
import { checkPasswordPolicy, hashPassword } from './passwords.js';
import { loginWithPassword, finishLogin, twoFactorHandler, resetPassword, normEmail } from './login.js';

export function pharmacyAuthRoutes({ validateRegistration, createPharmacy, pharmacyProfile, onVerified }) {
  const r = Router();
  const respond = (p, token) => ({ token, pharmacy: pharmacyProfile(p) });
  const sendVerify = async (p) => ({
    needsVerification: true, email: p.email,
    ...(await identity.codes.issue({ accountType: 'pharmacy', accountId: p.id, channel: 'email', destination: p.email, purpose: 'verify_email' })),
  });

  r.post('/register', rateLimit({ max: 10 }), async (req, res) => {
    const v = validateRegistration(req.body);
    if (req.body?.acceptTerms !== true) throw bad('Please accept the Terms and Privacy Policy to continue');
    v.email = normEmail(v.email);
    const problem = checkPasswordPolicy(v.password, { phone: v.phone, email: v.email });
    if (problem) throw bad(problem);
    if (await identity.repo.findByEmail('pharmacy', v.email)) throw new HttpError(409, 'A pharmacy with this email already exists. Please log in.');
    const id = await createPharmacy(v, await hashPassword(v.password));
    await bus.emit('account.registered', { actorType: 'pharmacy', actorId: id, ip: req.ip });
    res.status(201).json(await sendVerify({ id, email: v.email }));
  });

  r.post('/verify-email', rateLimit({ max: 15 }), async (req, res) => {
    const email = normEmail(req.body?.email);
    const p = await identity.repo.findByEmail('pharmacy', email);
    if (!p) throw bad('Code expired. Request a new one.');
    await identity.codes.consume({ destination: email, purpose: 'verify_email', code: req.body?.code });
    if (!p.email_verified) {
      await identity.repo.updateAccount('pharmacy', p.id, { email_verified: 1 });
      await bus.emit('account.email_verified', { actorType: 'pharmacy', actorId: p.id, ip: req.ip });
      await onVerified(p);
    }
    res.json(await finishLogin('pharmacy', await identity.repo.getAccount('pharmacy', p.id), req, respond));
  });

  r.post('/resend-code', rateLimit({ max: 5 }), async (req, res) => {
    const email = normEmail(req.body?.email);
    const purpose = req.body?.purpose === 'reset' ? 'reset_password' : 'verify_email';
    const p = await identity.repo.findByEmail('pharmacy', email);
    const out = p && (purpose === 'reset_password' || !p.email_verified)
      ? await identity.codes.issue({ accountType: 'pharmacy', accountId: p.id, channel: 'email', destination: email, purpose }) : {};
    res.json({ sent: true, ...(out.devOtp ? { devOtp: out.devOtp } : {}) }); // never reveals whether the account exists
  });

  r.post('/login', rateLimit({ max: 10 }), async (req, res) => {
    if (!req.body?.email || !req.body?.password) throw bad('Enter your email and password');
    const row = await identity.repo.findByEmail('pharmacy', normEmail(req.body.email));
    res.json(await loginWithPassword({
      type: 'pharmacy', row, password: req.body.password, req, wrong: 'Wrong email or password', respond,
      gate: async (p) => (p.email_verified ? null : sendVerify(p)),
    }));
  });

  r.post('/forgot-password', rateLimit({ max: 5 }), async (req, res) => {
    const p = await identity.repo.findByEmail('pharmacy', normEmail(req.body?.email));
    const out = p ? await identity.codes.issue({ accountType: 'pharmacy', accountId: p.id, channel: 'email', destination: p.email, purpose: 'reset_password' }) : {};
    res.json({ sent: true, ...(out.devOtp ? { devOtp: out.devOtp } : {}) }); // never reveals whether the account exists
  });

  r.post('/reset-password', rateLimit({ max: 10 }), async (req, res) => {
    const p = await identity.repo.findByEmail('pharmacy', normEmail(req.body?.email));
    if (!p) throw bad('Code expired. Request a new one.');
    await identity.codes.consume({ destination: p.email, purpose: 'reset_password', code: req.body?.code });
    await resetPassword('pharmacy', p, req.body?.password);
    res.json(await finishLogin('pharmacy', await identity.repo.getAccount('pharmacy', p.id), req, respond));
  });

  r.post('/2fa', rateLimit({ max: 15 }), twoFactorHandler('pharmacy', respond));
  return r;
}
