// Shared login steps for every account type: password check with lockout, the
// optional two-step login challenge, and password changes.
import bcrypt from 'bcryptjs';
import { HttpError, bad } from '../../lib/http.js';
import { bus } from '../../core/events.js';
import { startSession } from '../../lib/auth.js';
import { identity, deviceLabel } from './index.js';
import { checkPassword, checkPasswordPolicy, hashPassword } from './passwords.js';

// Compared against when the account doesn't exist, so response time doesn't reveal it.
const DUMMY_HASH = bcrypt.hashSync('medfinder-dummy-password', 10);

const lockNotice = () => ({
  subject: 'Someone tried to sign in to your MedFinder account',
  text: 'We locked your MedFinder account for 15 minutes after several wrong passwords. If this was you, wait and try again. If not, change your password after signing in and consider turning on two-step login.',
  html: '<p>We locked your MedFinder account for 15 minutes after several wrong passwords.</p><p>If this was you, wait and try again. If not, change your password after signing in and consider turning on two-step login.</p>',
});

/** Ends a successful sign-in: either a two-step challenge or a session. */
export async function finishLogin(type, row, req, respond) {
  if (row.totp_enabled) {
    const challenge = await identity.totp.createChallenge({ accountType: type, accountId: row.id, device: deviceLabel(req), ip: req.ip });
    return { needs2fa: true, challenge };
  }
  await bus.emit('auth.login', { actorType: type, actorId: row.id, ip: req.ip });
  return respond(row, await startSession(type, row.id, req));
}

/**
 * Checks a password with per-account lockout. `wrong` is the one message used for every
 * failure (unknown account, wrong password, locked), so attackers learn nothing.
 * `gate(row)` may return a response instead of signing in (e.g. "verify your email first").
 */
export async function loginWithPassword({ type, row, password, req, wrong, respond, gate }) {
  const { lockout, repo } = identity;
  if (!row || !row.password_hash) { await checkPassword(password, DUMMY_HASH); throw new HttpError(401, wrong); }
  if (lockout.isLocked(row)) throw new HttpError(401, wrong);
  if (!(await checkPassword(password, row.password_hash))) {
    const { lockedNow } = await lockout.recordFailure(type, row, { ip: req.ip });
    if (lockedNow && row.email) await identity.email.send({ to: row.email, ...lockNotice() }).catch((e) => console.error('Lock notice not sent:', e.message));
    throw new HttpError(401, wrong);
  }
  await lockout.recordSuccess(type, row);
  await repo.updateAccount(type, row.id, { password_weak: checkPasswordPolicy(password, { phone: row.phone, email: row.email }) ? 1 : 0 });
  if (row.status === 'suspended') throw new HttpError(403, 'This account has been suspended. Contact support.');
  const gated = gate ? await gate(row) : null;
  if (gated) return gated;
  return finishLogin(type, row, req, respond);
}

/** POST /auth/2fa handler: the second step of signing in. */
export const twoFactorHandler = (type, respond) => async (req, res) => {
  const done = await identity.totp.completeChallenge(req.body?.challenge, req.body?.code);
  if (done.accountType !== type) throw new HttpError(401, 'This sign-in has expired. Please sign in again.');
  const row = await identity.repo.getAccount(type, done.accountId);
  await bus.emit('auth.login', { actorType: type, actorId: row.id, ip: req.ip, details: { twoFactor: true } });
  res.json(await respond(row, await startSession(type, row.id, req)));
};

/** Change password while signed in; other devices are signed out. */
export async function changePassword(type, req, current, next) {
  const row = await identity.repo.getAccount(type, req.user.id);
  if (!(await checkPassword(current, row.password_hash))) throw bad('Current password is incorrect');
  const problem = checkPasswordPolicy(next, { phone: row.phone, email: row.email });
  if (problem) throw bad(problem);
  await identity.repo.updateAccount(type, row.id, { password_hash: await hashPassword(next), password_weak: 0 });
  await identity.sessions.revokeAll(type, row.id, { except: req.user.sid });
  await bus.emit('account.password_changed', { actorType: type, actorId: row.id, ip: req.ip });
}

/** Set a new password after a reset code; all sessions are signed out. */
export async function resetPassword(type, row, password) {
  const problem = checkPasswordPolicy(password, { phone: row.phone, email: row.email });
  if (problem) throw bad(problem);
  await identity.repo.updateAccount(type, row.id, { password_hash: await hashPassword(password), password_weak: 0, email_verified: 1, failed_logins: 0, locked_until: null, first_failed_at: null });
  await identity.sessions.revokeAll(type, row.id);
  await bus.emit('account.password_changed', { actorType: type, actorId: row.id, details: { reset: true } });
}

export const normEmail = (e) => String(e ?? '').trim().toLowerCase();
