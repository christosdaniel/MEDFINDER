// Two-step login with an authenticator app (TOTP, RFC 6238) plus one-time backup codes.
import * as OTPAuth from 'otpauth';
import QRCode from 'qrcode';
import bcrypt from 'bcryptjs';
import { HttpError } from '../../lib/http.js';
import { encryptText, decryptText, hasDataKey, randomToken } from '../../core/crypto.js';

const totpFor = (secret, label = 'MedFinder') => new OTPAuth.TOTP({ issuer: 'MedFinder Ghana', label, secret, algorithm: 'SHA1', digits: 6, period: 30 });

export function createTotp({ repo, bus }) {
  const needKey = () => { if (!hasDataKey()) throw new HttpError(503, "Two-step login isn't available yet. Please try again later."); };
  const secretOf = (account) => OTPAuth.Secret.fromBase32(decryptText(account.totp_secret_enc));
  const checkApp = (account, code) => account.totp_secret_enc && totpFor(secretOf(account)).validate({ token: String(code), window: 1 }) !== null;

  const service = {
    async beginSetup(accountType, account) {
      needKey();
      if (account.totp_enabled) throw new HttpError(400, 'Two-step login is already on');
      const secret = new OTPAuth.Secret({ size: 20 });
      await repo.updateAccount(accountType, account.id, { totp_secret_enc: encryptText(secret.base32), totp_enabled: 0 });
      const otpauthUrl = totpFor(secret, account.email || account.phone || `account-${account.id}`).toString();
      return { secret: secret.base32, otpauthUrl, qrPng: await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 240 }) };
    },

    async confirmSetup(accountType, accountId, code) {
      needKey();
      const account = await repo.getAccount(accountType, accountId);
      if (!account?.totp_secret_enc) throw new HttpError(400, 'Start two-step login setup first');
      if (!checkApp(account, code)) throw new HttpError(400, 'Incorrect code');
      const backupCodes = Array.from({ length: 10 }, () => randomToken(6).replace(/[-_]/g, 'x').slice(0, 8).toLowerCase());
      const hashes = await Promise.all(backupCodes.map((c) => bcrypt.hash(c, 8)));
      await repo.updateAccount(accountType, accountId, { totp_enabled: 1, backup_codes: JSON.stringify(hashes) });
      await bus.emit('auth.2fa_enabled', { actorType: accountType, actorId: accountId });
      return { backupCodes };
    },

    async disable(accountType, accountId, { by } = {}) {
      await repo.updateAccount(accountType, accountId, { totp_enabled: 0, totp_secret_enc: null, backup_codes: null });
      await bus.emit('auth.2fa_disabled', { actorType: by?.type || accountType, actorId: by?.id ?? accountId, target: `${accountType}:${accountId}` });
    },

    /** An authenticator code, or an unused backup code (which is then used up). */
    async verifyCode(accountType, account, code) {
      if (!account?.totp_enabled) return false;
      const c = String(code ?? '').trim().replace(/\s/g, '');
      if (/^\d{6}$/.test(c)) return checkApp(account, c);
      const hashes = JSON.parse(account.backup_codes || '[]');
      for (let i = 0; i < hashes.length; i++) {
        if (await bcrypt.compare(c.toLowerCase(), hashes[i])) {
          hashes.splice(i, 1);
          await repo.updateAccount(accountType, account.id, { backup_codes: JSON.stringify(hashes) });
          return true;
        }
      }
      return false;
    },

    async createChallenge({ accountType, accountId, device, ip }) {
      const id = randomToken(24);
      await repo.insertChallenge({ id, accountType, accountId, device, ip });
      return id;
    },

    async completeChallenge(challengeId, code) {
      const ch = await repo.getChallenge(String(challengeId || ''));
      if (!ch || ch.used || ch.expired || ch.attempts >= 5) throw new HttpError(401, 'This sign-in has expired. Please sign in again.');
      const account = await repo.getAccount(ch.account_type, ch.account_id);
      if (!(await service.verifyCode(ch.account_type, account, code))) {
        await repo.bumpChallenge(ch.id);
        throw new HttpError(401, 'Incorrect code');
      }
      await repo.useChallenge(ch.id);
      return { accountType: ch.account_type, accountId: ch.account_id, device: ch.device, ip: ch.ip };
    },
  };
  return service;
}
