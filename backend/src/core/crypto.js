// Encryption for private data (prescriptions, insurance cards, 2FA secrets).
// AES-256-GCM: confidentiality plus tamper detection. The key lives only in the
// server's environment (DATA_ENCRYPTION_KEY), never in the database or the repo.
import crypto from 'node:crypto';
import { config } from '../config.js';

export const hasDataKey = () => !!config.dataKey;
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
const keyId = () => sha256(config.dataKey).slice(0, 8);

function key() {
  if (!config.dataKey) throw new Error('DATA_ENCRYPTION_KEY is not set');
  return config.dataKey;
}

export function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { keyId: keyId(), iv, tag: cipher.getAuthTag(), data };
}

export function decrypt({ keyId: id, iv, tag, data }) {
  if (id && id !== keyId()) throw new Error('Encrypted with a different key');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

/** Small values (e.g. TOTP secrets) as one storable string. */
export const encryptText = (s) => { const b = encrypt(Buffer.from(s)); return [b.keyId, b.iv, b.tag, b.data].map((x) => (Buffer.isBuffer(x) ? x.toString('base64') : x)).join('.'); };
export const decryptText = (s) => { const [k, iv, tag, data] = s.split('.'); return decrypt({ keyId: k, iv: Buffer.from(iv, 'base64'), tag: Buffer.from(tag, 'base64'), data: Buffer.from(data, 'base64') }).toString(); };
