// Browser notifications (Web Push) for the patient web app; the same steps as web-shared/src/push.tsx.
// public/sw.js shows them. The app isn't a workspace, so this is a copy rather than an import.
import { api } from './api';
import { isIos, isStandalone, webBase } from './web-base';
import type { PushStatus } from './push';

const FLAG = 'mf_push_on_patient';
const supported = () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function keyBytes(base64url: string) {
  const s = atob((base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
const currentSub = async () => (await navigator.serviceWorker.getRegistration(webBase()))?.pushManager.getSubscription() ?? null;
const send = (base: string, sub: PushSubscription) => {
  const j = sub.toJSON();
  return api.post(`${base}/push/devices`, { kind: 'web', platform: 'web', subscription: { endpoint: j.endpoint, keys: j.keys } });
};

async function status(): Promise<PushStatus> {
  // iPhone and iPad only allow web notifications once the app is on the Home Screen.
  if (isIos() && !isStandalone()) return 'needs-home-screen';
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const sub = await currentSub();
  return sub && localStorage.getItem(FLAG) === '1' && Notification.permission === 'granted' ? 'on' : 'off';
}

export const webPush = {
  status,
  async turnOn(base: string): Promise<PushStatus> {
    const now = await status();
    if (now !== 'off' && now !== 'on') return now;
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return perm === 'denied' ? 'blocked' : 'off';
    const reg = await navigator.serviceWorker.register(`${webBase()}sw.js`, { scope: webBase() });
    await navigator.serviceWorker.ready;
    try {
      const { key } = await api.get<{ key: string }>('/push/web-key');
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
      await send(base, sub);
    } catch { return 'unsupported'; }
    localStorage.setItem(FLAG, '1');
    return 'on';
  },
  async turnOff(base: string): Promise<void> {
    if (!supported()) return;
    localStorage.removeItem(FLAG);
    const sub = await currentSub();
    if (!sub) return;
    await api.del(`${base}/push/devices`, { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  },
};
