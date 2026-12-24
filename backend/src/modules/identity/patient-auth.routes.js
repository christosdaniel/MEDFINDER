// Patient sign-up and sign-in. Codes go to the patient's email (SMS can be added later).
// Dependencies the module doesn't own (profile shape, welcome message) are injected.
import { Router } from 'express';
import { db } from '../../db.js';
import { rateLimit } from '../../lib/auth.js';
import { validate, normalizePhone, PHONE_RE, EMAIL_RE, bad, HttpError } from '../../lib/http.js';
import { identity } from './index.js';
import { bus } from '../../core/events.js';
import { hashPassword, checkPasswordPolicy } from './passwords.js';
import { loginWithPassword, finishLogin, twoFactorHandler, resetPassword, normEmail } from './login.js';
import { POLICY_VERSION } from '../privacy/policy-version.js';

const WRONG = 'Wrong phone number, email or password';
const verified = (p) => !!(p.email_verified || p.phone_verified);

export function patientAuthRoutes({ patientProfile, onVerified }) {
  const r = Router();
  const respond = async (p, token) => {
    await db.run('UPDATE patients SET last_login_at = now() WHERE id = ?', p.id);
    return { token, patient: patientProfile(await identity.repo.getAccount('patient', p.id)) };
  };
  const findByLogin = async (login) => {
    const s = String(login ?? '').trim();
    return s.includes('@') ? identity.repo.findByEmail('patient', normEmail(s)) : identity.repo.findPatientByPhone(normalizePhone(s));
  };
  const sendVerify = async (p) => ({
    needsVerification: true, email: p.email,
    ...(await identity.codes.issue({ accountType: 'patient', accountId: p.id, channel: 'email', destination: p.email, purpose: 'verify_email' })),
  });

  r.post('/register', rateLimit({ max: 10 }), async (req, res) => {
    const body = { ...req.body, phone: normalizePhone(req.body?.phone), email: normEmail(req.body?.email) || undefined };
    const v = validate(body, {
      firstName: { required: true, max: 60 },
      lastName: { required: true, max: 60 },
      phone: { required: true, pattern: PHONE_RE, message: 'must be a valid phone number e.g. 024 123 4567' },
      email: { required: true, pattern: EMAIL_RE, message: 'must be a valid email address' },
      password: { required: true, max: 100 },
      age: { type: 'number', min: 1, max: 120, int: true },
    });
    if (req.body?.acceptTerms !== true) throw bad('Please accept the Terms and Privacy Policy to continue');
    const problem = checkPasswordPolicy(v.password, { phone: v.phone, email: v.email });
    if (problem) throw bad(problem);

    const byPhone = await identity.repo.findPatientByPhone(v.phone);
    if (byPhone && verified(byPhone)) throw new HttpError(409, 'An account with this phone number already exists. Please log in.');
    const byEmail = await identity.repo.findByEmail('patient', v.email);
    if (byEmail && byEmail.id !== byPhone?.id) {
      if (verified(byEmail)) throw new HttpError(409, 'An account with this email already exists. Please log in.');
      await db.run('UPDATE patients SET email = NULL WHERE id = ?', byEmail.id); // abandoned, never-verified sign-up
    }
    const hash = await hashPassword(v.password);
    let id = byPhone?.id;
    if (byPhone) {
      await db.run(`UPDATE patients SET first_name = ?, last_name = ?, email = ?, age = ?, password_hash = ?, consent_version = ?, consented_at = now() WHERE id = ?`,
        v.firstName, v.lastName, v.email, v.age ?? null, hash, POLICY_VERSION, id);
    } else {
      id = (await db.get(`INSERT INTO patients (first_name, last_name, phone, email, age, password_hash, consent_version, consented_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, now()) RETURNING id`, v.firstName, v.lastName, v.phone, v.email, v.age ?? null, hash, POLICY_VERSION)).id;
    }
    await bus.emit('account.registered', { actorType: 'patient', actorId: id, ip: req.ip });
    res.status(201).json(await sendVerify({ id, email: v.email }));
  });

  r.post('/verify-email', rateLimit({ max: 15 }), async (req, res) => {
    const email = normEmail(req.body?.email);
    const p = await identity.repo.findByEmail('patient', email);
    if (!p) throw bad('Code expired. Request a new one.');
    await identity.codes.consume({ destination: email, purpose: 'verify_email', code: req.body?.code });
    const firstTime = !verified(p);
    await identity.repo.updateAccount('patient', p.id, { email_verified: 1 });
    await bus.emit('account.email_verified', { actorType: 'patient', actorId: p.id, ip: req.ip });
    if (firstTime) await onVerified(p);
    res.json(await finishLogin('patient', { ...p, email_verified: 1 }, req, respond));
  });

  r.post('/resend-code', rateLimit({ max: 5 }), async (req, res) => {
    const email = normEmail(req.body?.email);
    const purpose = req.body?.purpose === 'reset' ? 'reset_password' : 'verify_email';
    const p = await identity.repo.findByEmail('patient', email);
    const out = p && (purpose === 'reset_password' || !p.email_verified)
      ? await identity.codes.issue({ accountType: 'patient', accountId: p.id, channel: 'email', destination: email, purpose }) : {};
    res.json({ sent: true, ...(out.devOtp ? { devOtp: out.devOtp } : {}) }); // never reveals whether the account exists
  });

  r.post('/login', rateLimit({ max: 10 }), async (req, res) => {
    const login = req.body?.login ?? req.body?.phone ?? req.body?.email; // older app versions send { phone }
    if (!login || !req.body?.password) throw bad('Enter your phone number or email and your password');
    const row = await findByLogin(login);
    res.json(await loginWithPassword({
      type: 'patient', row, password: req.body.password, req, wrong: WRONG, respond,
      gate: async (p) => {
        if (verified(p)) return null;
        if (!p.email) throw new HttpError(403, 'Please finish signing up: register again with your email address.');
        return sendVerify(p);
      },
    }));
  });

  r.post('/forgot-password', rateLimit({ max: 5 }), async (req, res) => {
    const p = await findByLogin(req.body?.login ?? req.body?.phone ?? req.body?.email);
    // Same answer whether or not the account exists.
    const out = p?.email ? await identity.codes.issue({ accountType: 'patient', accountId: p.id, channel: 'email', destination: p.email, purpose: 'reset_password' }) : {};
    res.json({ sent: true, ...(out.devOtp ? { devOtp: out.devOtp } : {}) }); // never reveals whether the account exists
  });

  r.post('/reset-password', rateLimit({ max: 10 }), async (req, res) => {
    const p = await findByLogin(req.body?.login ?? req.body?.phone ?? req.body?.email);
    if (!p?.email) throw bad('Code expired. Request a new one.');
    await identity.codes.consume({ destination: p.email, purpose: 'reset_password', code: req.body?.code });
    await resetPassword('patient', p, req.body?.password);
    res.json(await finishLogin('patient', await identity.repo.getAccount('patient', p.id), req, respond));
  });

  r.post('/2fa', rateLimit({ max: 15 }), twoFactorHandler('patient', respond));
  return r;
}
