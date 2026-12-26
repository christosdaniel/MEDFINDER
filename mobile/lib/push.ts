// Notifications on this phone (Firebase on Android) or browser (Web Push, see web-push.ts).
// Turning them on registers this device with the server; turning off or signing out removes it.
import { Alert, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { api } from './api';
import { getItem, setItem } from './storage';
import { webPush } from './web-push';
export { routeForNotification } from './push-routes';

export type PushStatus = 'on' | 'off' | 'blocked' | 'unsupported' | 'needs-home-screen';

const TOKEN_KEY = 'mf_push_token';
const ASK_OFF_KEY = 'mf_push_ask_off';
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;

// Show notifications that arrive while the app is open, too.
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

/** Android channels: order news makes a sound and shows at once; the rest is quieter. */
export async function setUpChannels() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('orders', { name: 'Orders', importance: Notifications.AndroidImportance.HIGH, sound: 'default', vibrationPattern: [0, 250, 150, 250] });
  await Notifications.setNotificationChannelAsync('updates', { name: 'Updates', importance: Notifications.AndroidImportance.DEFAULT });
}

/** Phones: Android only until the iPhone app (and its Apple key in Firebase) exists. */
const phoneSupported = () => Platform.OS === 'android';

export async function pushStatus(): Promise<PushStatus> {
  if (Platform.OS === 'web') return webPush.status();
  if (!phoneSupported()) return 'unsupported';
  const perm = await Notifications.getPermissionsAsync();
  if (perm.status === 'denied' && !perm.canAskAgain) return 'blocked';
  return perm.granted && (await getItem(TOKEN_KEY)) ? 'on' : 'off';
}

export async function turnOnPush(): Promise<PushStatus> {
  if (Platform.OS === 'web') return webPush.turnOn('/patient');
  if (!phoneSupported()) return 'unsupported';
  await setUpChannels();
  const perm = await Notifications.requestPermissionsAsync();
  if (!perm.granted) return perm.canAskAgain ? 'off' : 'blocked';
  let token: string;
  try { token = (await Notifications.getDevicePushTokenAsync()).data as string; } catch { return 'unsupported'; } // no Firebase in this build
  await api.post('/patient/push/devices', { kind: 'fcm', token, platform: 'android' });
  await setItem(TOKEN_KEY, token);
  return 'on';
}

export async function turnOffPush(): Promise<void> {
  if (Platform.OS === 'web') { await webPush.turnOff('/patient'); return; }
  const token = await getItem(TOKEN_KEY);
  if (token) await api.del('/patient/push/devices', { token }).catch(() => {});
  await setItem(TOKEN_KEY, null);
}

/** After an order is placed: offer notifications, unless they're on, blocked, or "Not now" was within 30 days. */
export async function maybeAskAfterOrder(): Promise<void> {
  if ((await pushStatus()) !== 'off') return;
  const off = Number(await getItem(ASK_OFF_KEY));
  if (off && Date.now() - off < THIRTY_DAYS) return;
  const question = 'Get a notification when your order is accepted and ready?';
  const notNow = () => setItem(ASK_OFF_KEY, String(Date.now())).catch(() => {});
  if (Platform.OS === 'web') {
    if (window.confirm(question)) await turnOnPush().catch(() => {}); else await notNow();
    return;
  }
  await new Promise<void>((done) => Alert.alert('Notifications', question, [
    { text: 'Not now', style: 'cancel', onPress: () => { notNow(); done(); } },
    { text: 'Turn on', onPress: () => { turnOnPush().catch(() => {}).finally(done); } },
  ], { cancelable: true, onDismiss: () => { notNow(); done(); } }));
}

/** Text under the switch for states where it can't simply be flipped. */
export const PUSH_HINT: Partial<Record<PushStatus, string>> = {
  blocked: "Notifications are blocked for this site. Allow them in your browser's site settings, then try again.",
  'needs-home-screen': 'On iPhone, add MedFinder to your Home Screen first (tap Share, then Add to Home Screen), then turn this on.',
  unsupported: "Notifications aren't available on this device yet.",
};
