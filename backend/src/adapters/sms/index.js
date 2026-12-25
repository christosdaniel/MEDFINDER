// SMS adapter. Ghana providers (Hubtel, Arkesel, mNotify) plug in here with the same
// interface: { name, available, send({ to, text }) }.
import { consoleSms } from './console.js';

export function createSmsSender(config) {
  // Add real providers here, e.g. if (config.sms.provider === 'hubtel') return hubtelSms(...)
  return consoleSms({ isProd: config.isProd });
}
