// Push wiring: devices repository, senders built from config, and the service notify() calls.
import { db } from '../../db.js';
import { createPushRepo } from './push.repository.js';
import { createPushService } from './push.service.js';
import { createFcmSender, createWebSender } from './senders.js';
import { getVapid } from './vapid.js';

const parseAccount = (raw) => { try { const a = raw && JSON.parse(raw); return a?.project_id && a?.private_key ? a : null; } catch { return null; } };

const defaults = () => {
  const account = parseAccount(process.env.FIREBASE_SERVICE_ACCOUNT);
  return { fcm: account ? createFcmSender({ serviceAccount: account }) : null, web: createWebSender({ getVapid }) };
};
let senders = defaults();
export const setPushSenders = (s) => { senders = { ...senders, ...s }; };
export const resetPushSenders = () => { senders = defaults(); };

export const pushRepo = createPushRepo(db);
export const push = createPushService({ repo: pushRepo, getSenders: () => senders });
export const webPublicKey = async () => (await getVapid()).publicKey;
export const firebaseConfigured = () => !!senders.fcm;
