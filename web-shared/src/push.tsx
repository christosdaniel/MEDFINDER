// Browser notifications (Web Push) for the pharmacy portal and admin console.
// The service worker (public/sw.js) shows them; this file turns them on or off for this browser.
import { useEffect, useState } from 'react';
import type { createApi } from './api';

type Api = ReturnType<typeof createApi>;

export type WebPushStatus = 'on' | 'off' | 'blocked' | 'unsupported' | 'needs-home-screen';

const scope = () => import.meta.env.BASE_URL || '/';
const flagKey = (base: string) => `mf_push_on${base.replace(/\//g, '_')}`;
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export const PUSH_TEXT = {
  blocked: "Notifications are blocked for this site. Allow them in your browser's site settings, then try again.",
  homeScreen: 'On iPhone, add MedFinder to your Home Screen first (tap Share, then Add to Home Screen), then turn this on.',
  unsupported: "This browser can't show notifications.",
};

function keyBytes(base64url: string) {
  const s = atob((base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
const registration = async () => navigator.serviceWorker.register(`${scope()}sw.js`, { scope: scope() });

export async function webPushStatus(base: string): Promise<WebPushStatus> {
  // iPhone and iPad only allow web notifications once the site is on the Home Screen.
  if (isIos() && !standalone()) return 'needs-home-screen';
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const reg = await navigator.serviceWorker.getRegistration(scope());
  const sub = await reg?.pushManager.getSubscription();
  return sub && localStorage.getItem(flagKey(base)) === '1' && Notification.permission === 'granted' ? 'on' : 'off';
}

const send = (api: Api, base: string, sub: PushSubscription) => {
  const j = sub.toJSON();
  return api.post(`${base}/push/devices`, { kind: 'web', platform: 'web', subscription: { endpoint: j.endpoint, keys: j.keys } });
};

/** Ask the browser, subscribe with our server's key, and register this browser for the signed-in account. */
export async function turnOnWebPush(api: Api, base: string): Promise<WebPushStatus> {
  const now = await webPushStatus(base);
  if (now === 'unsupported' || now === 'needs-home-screen' || now === 'blocked') return now;
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return perm === 'denied' ? 'blocked' : 'off';
  const reg = await registration();
  await navigator.serviceWorker.ready;
  try {
    const { key } = await api.get<{ key: string }>('/push/web-key');
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
    await send(api, base, sub);
  } catch (e: any) {
    (window as any).__mfPushError = String(e?.message || e);
    return 'unsupported';
  }
  localStorage.setItem(flagKey(base), '1');
  return 'on';
}

export async function turnOffWebPush(api: Api, base: string): Promise<void> {
  localStorage.removeItem(flagKey(base));
  const sub = await (await navigator.serviceWorker?.getRegistration(scope()))?.pushManager.getSubscription();
  if (!sub) return;
  await api.del(`${base}/push/devices`, { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}

/** After sign-in: if this browser has notifications on, tie it to the account that's signed in now. */
export async function syncWebPush(api: Api, base: string) {
  if ((await webPushStatus(base).catch(() => 'off')) !== 'on') return;
  const sub = await (await navigator.serviceWorker.getRegistration(scope()))?.pushManager.getSubscription();
  if (sub) await send(api, base, sub).catch(() => {});
}

export function useWebPush(api: Api, base: string) {
  const [status, setStatus] = useState<WebPushStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { webPushStatus(base).then(setStatus).catch(() => setStatus('unsupported')); }, [base]);
  const turnOn = async () => { setBusy(true); try { setStatus(await turnOnWebPush(api, base)); } finally { setBusy(false); } };
  const turnOff = async () => { setBusy(true); try { await turnOffWebPush(api, base); setStatus('off'); } finally { setBusy(false); } };
  return { status, busy, turnOn, turnOff };
}

/** On/off switch for this browser, with the reason when it can't be turned on. */
export function PushSwitch({ api, base, hint: what }: { api: Api; base: string; hint: string }) {
  const { status, busy, turnOn, turnOff } = useWebPush(api, base);
  const hint = status === 'blocked' ? PUSH_TEXT.blocked : status === 'needs-home-screen' ? PUSH_TEXT.homeScreen : status === 'unsupported' ? PUSH_TEXT.unsupported : null;
  return (
    <div className="stack" style={{ gap: 6 }}>
      <label className="row" style={{ justifyContent: 'space-between', cursor: status === 'on' || status === 'off' ? 'pointer' : 'default' }}>
        <span><strong>Notifications on this browser</strong><span className="muted small" style={{ display: 'block' }}>{what}</span></span>
        <input type="checkbox" role="switch" aria-label="Notifications on this browser" checked={status === 'on'} disabled={busy || !(status === 'on' || status === 'off')}
          onChange={(e) => (e.target.checked ? turnOn() : turnOff())} style={{ width: 22, height: 22, accentColor: 'var(--green2)' }} />
      </label>
      {hint && <p className="muted small">{hint}</p>}
    </div>
  );
}
