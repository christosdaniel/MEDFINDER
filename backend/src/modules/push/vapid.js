// Web Push keys (VAPID): made by the server on first need, kept in settings with the private key encrypted.
import * as webpush from 'web-push';
import { db } from '../../db.js';
import { encryptText, decryptText, hasDataKey } from '../../core/crypto.js';

let cached = null;
export async function getVapid() {
  if (cached) return cached;
  const pub = (await db.get(`SELECT value FROM settings WHERE key = 'push_vapid_public'`))?.value;
  const enc = (await db.get(`SELECT value FROM settings WHERE key = 'push_vapid_private_enc'`))?.value;
  if (pub && enc && hasDataKey()) { cached = { publicKey: pub, privateKey: decryptText(enc) }; return cached; }
  const keys = webpush.generateVAPIDKeys();
  // Without a data key (some local runs) the keys live only for this process.
  if (hasDataKey()) {
    await db.run(`INSERT INTO settings (key, value) VALUES ('push_vapid_public', ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, keys.publicKey);
    await db.run(`INSERT INTO settings (key, value) VALUES ('push_vapid_private_enc', ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, encryptText(keys.privateKey));
  }
  cached = keys;
  return cached;
}
