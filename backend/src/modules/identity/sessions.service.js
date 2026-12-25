// Revocable sessions. The login token carries a session id; the session row decides
// whether it is still valid, so a device can be signed out at any time.
import jwt from 'jsonwebtoken';
import { HttpError } from '../../lib/http.js';
import { randomToken } from '../../core/crypto.js';

const DAY = 86_400;
export const LIFETIME = { patient: 60 * DAY, pharmacy: 30 * DAY, admin: 12 * 3600 };

export function createSessions({ repo, config, bus }) {
  const expired = () => new HttpError(401, 'Session expired, please sign in again');
  return {
    async start({ accountType, accountId, device, ip }) {
      const sessionId = randomToken(24);
      await repo.insertSession({ id: sessionId, accountType, accountId, device: String(device || '').slice(0, 120) || null, ip, lifetimeSeconds: LIFETIME[accountType] });
      const token = jwt.sign({ role: accountType, sid: sessionId }, config.jwtSecret, { subject: String(accountId), expiresIn: accountType === 'admin' ? '12h' : '365d' });
      return { token, sessionId };
    },

    async verify(token) {
      let payload;
      try { payload = jwt.verify(token, config.jwtSecret); } catch { throw expired(); }
      if (!payload.sid) throw expired(); // tokens from before sessions existed
      const s = await repo.getSession(payload.sid);
      const id = Number(payload.sub);
      if (!s || s.revoked_at || s.expired || s.account_type !== payload.role || s.account_id !== id) throw expired();
      if (s.stale) await repo.touchSession(s.id, LIFETIME[s.account_type]);
      return { role: payload.role, id, sid: payload.sid };
    },

    async list(accountType, accountId, currentSid) {
      return (await repo.listSessions(accountType, accountId)).map((s) => ({
        id: s.id, device: s.device || 'Unknown device', ip: s.ip, createdAt: s.created_at, lastSeenAt: s.last_seen_at, current: s.id === currentSid,
      }));
    },
    async revoke(accountType, accountId, sid) {
      await repo.revokeSession(accountType, accountId, sid);
      await bus.emit('auth.session_revoked', { actorType: accountType, actorId: accountId, details: { all: false } });
    },
    async revokeAll(accountType, accountId, { except } = {}) {
      await repo.revokeSessions(accountType, accountId, except);
      await bus.emit('auth.session_revoked', { actorType: accountType, actorId: accountId, details: { all: true } });
    },
  };
}
