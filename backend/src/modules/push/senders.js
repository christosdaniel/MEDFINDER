// Senders (Strategy): each turns one device + message into 'ok', 'gone' (forget this device) or 'error' (try later).
import * as webpush from 'web-push';

/** Firebase Cloud Messaging, HTTP v1 API. Phones only; no analytics. */
export function createFcmSender({ serviceAccount, fetch = globalThis.fetch, getAccessToken }) {
  const tokenFn = getAccessToken ?? (async () => {
    const { JWT } = await import('google-auth-library');
    const jwt = new JWT({ email: serviceAccount.client_email, key: serviceAccount.private_key, scopes: ['https://www.googleapis.com/auth/firebase.messaging'] });
    return (await jwt.authorize()).access_token;
  });
  const url = `https://fcm.googleapis.com/v1/projects/${serviceAccount.project_id}/messages:send`;
  return {
    async send(device, { title, body, data = {}, channel }) {
      const message = {
        token: device.token,
        notification: { title, body },
        data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)])),
        android: { priority: channel === 'orders' ? 'high' : 'normal', notification: { channel_id: channel } },
        apns: { payload: { aps: { sound: 'default' } } },
      };
      const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${await tokenFn()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ message }) });
      if (res.ok) return 'ok';
      const err = (await res.json().catch(() => ({})))?.error ?? {};
      const codes = (err.details ?? []).map((d) => d.errorCode);
      if (codes.includes('UNREGISTERED') || (res.status === 400 && err.status === 'INVALID_ARGUMENT' && /token/i.test(err.message ?? ''))) return 'gone';
      return 'error';
    },
  };
}

/** Standard Web Push (Chrome, Edge, Firefox, Safari), signed with our own VAPID keys. */
export function createWebSender({ getVapid, subject = 'https://christosdaniel.github.io/MEDFINDER/' }) {
  return {
    async send(device, { title, body, data = {} }) {
      const { publicKey, privateKey } = await getVapid();
      try {
        await webpush.sendNotification({ endpoint: device.token, keys: { p256dh: device.p256dh, auth: device.auth } },
          JSON.stringify({ title, body, data }), { TTL: 86400, vapidDetails: { subject, publicKey, privateKey } });
        return 'ok';
      } catch (e) {
        return e?.statusCode === 404 || e?.statusCode === 410 ? 'gone' : 'error';
      }
    },
  };
}
