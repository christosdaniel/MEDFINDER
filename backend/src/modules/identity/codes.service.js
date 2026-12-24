// Verification codes (sign-up, password reset), delivered by email or SMS.
// Strategy: the channel picks the sender; the rules are the same for both.
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { HttpError } from '../../lib/http.js';
import { codeMessage } from '../../adapters/email/index.js';

const MAX_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

export const maskEmail = (e) => { const [u, d] = String(e).split('@'); return `${u.slice(0, 1)}***@${d}`; };
export const maskPhone = (p) => `${String(p).slice(0, 4)} *** *** ${String(p).slice(-3)}`;

export function createCodeService({ repo, email, sms, config, bus }) {
  const working = (channel) => (channel === 'sms' ? sms.available : !(config.isProd && email.name === 'console'));

  return {
    /** Which channel can deliver right now: 'email' | 'sms' | 'console' | 'unavailable'. */
    status: () => (email.name !== 'console' ? 'email' : sms.available && sms.name !== 'console' ? 'sms' : config.isProd ? 'unavailable' : 'console'),

    async issue({ accountType, accountId, channel = 'email', destination, purpose }) {
      if (!working(channel)) throw new HttpError(503, 'Verification is temporarily unavailable. Please try again later.');
      if ((await repo.countRecentCodes(destination)) >= MAX_PER_HOUR) {
        throw new HttpError(429, 'Too many codes requested. Please wait an hour and try again.');
      }
      const code = String(crypto.randomInt(100000, 1000000));
      await repo.cancelCodes(destination, purpose);
      await repo.insertCode({ accountType, accountId, channel, destination, purpose, codeHash: await bcrypt.hash(code, 8) });
      try {
        if (channel === 'sms') await sms.send({ to: destination, text: codeMessage(code).text });
        else await email.send({ to: destination, ...codeMessage(code) });
      } catch (e) {
        console.error('Code delivery failed:', e.message);
        throw new HttpError(503, 'We could not send your code right now. Please try again in a few minutes.');
      }
      await bus.emit('auth.code_sent', { actorType: accountType, actorId: accountId, details: { channel, purpose } });
      const sentTo = channel === 'sms' ? maskPhone(destination) : maskEmail(destination);
      // Codes are only ever shown outside production (local testing).
      return config.exposeDevOtp && !config.isProd ? { sentTo, devOtp: code } : { sentTo };
    },

    async consume({ destination, purpose, code }) {
      const row = await repo.latestCode(destination, purpose);
      if (!row) throw new HttpError(400, 'Code expired. Request a new one.');
      if (row.attempts >= MAX_ATTEMPTS) throw new HttpError(400, 'Too many wrong attempts. Request a new code.');
      if (!(await bcrypt.compare(String(code ?? ''), row.code_hash))) {
        await repo.bumpCodeAttempts(row.id);
        throw new HttpError(400, 'Incorrect code');
      }
      await repo.useCode(row.id);
      return { accountType: row.account_type, accountId: row.account_id };
    },
  };
}
