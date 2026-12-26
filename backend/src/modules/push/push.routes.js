// Turn notifications on or off for the device the request comes from.
import { Router } from 'express';
import { bad } from '../../lib/http.js';
import { bus } from '../../core/events.js';
import { pushRepo, webPublicKey } from './index.js';

const CANT = "This device can't receive notifications";
const PLATFORMS = new Set(['android', 'ios', 'web']);
const okString = (s, min, max) => typeof s === 'string' && s.length >= min && s.length <= max;
// Browsers' push services (Chrome/Edge via Google, Safari, Firefox, Windows). The server sends to
// the endpoint, so anything else is refused rather than letting an account aim it at any address.
const PUSH_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', 'push.apple.com', 'push.services.mozilla.com', 'notify.windows.com'];
const pushServiceUrl = (s) => {
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch { return false; }
};

/** Reads { kind:'fcm', token, platform } or { kind:'web', subscription:{ endpoint, keys }, platform }. */
function parseDevice(body = {}) {
  const platform = body.platform;
  if (!PLATFORMS.has(platform)) throw bad(CANT);
  if (body.kind === 'fcm') {
    if (!okString(body.token, 10, 1000) || platform === 'web') throw bad(CANT);
    return { kind: 'fcm', token: body.token, platform };
  }
  if (body.kind === 'web') {
    const s = body.subscription ?? {};
    if (!okString(s.endpoint, 10, 1000) || !pushServiceUrl(s.endpoint) || !okString(s.keys?.p256dh, 1, 300) || !okString(s.keys?.auth, 1, 300)) throw bad(CANT);
    return { kind: 'web', token: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth, platform };
  }
  throw bad(CANT);
}

export function pushDeviceRoutes(role) {
  const r = Router();
  r.post('/devices', async (req, res) => {
    const d = parseDevice(req.body);
    await pushRepo.add({ ...d, accountType: role, accountId: req.user.id, sessionId: req.user.sid ?? null });
    await bus.emit('push.device_added', { actorType: role, actorId: req.user.id, target: `${role}:${req.user.id}`, details: { platform: d.platform }, ip: req.ip });
    res.status(201).json({ ok: true });
  });
  r.delete('/devices', async (req, res) => {
    const token = req.body?.token ?? req.body?.endpoint;
    if (typeof token === 'string' && token) {
      const { rowCount } = await pushRepo.removeOwned(role, req.user.id, token);
      if (rowCount) await bus.emit('push.device_removed', { actorType: role, actorId: req.user.id, target: `${role}:${req.user.id}`, ip: req.ip });
    }
    res.json({ ok: true });
  });
  return r;
}

/** Public: the key browsers need to subscribe. */
export function pushPublicRoutes() {
  const r = Router();
  r.get('/web-key', async (_req, res) => res.json({ key: await webPublicKey() }));
  return r;
}
