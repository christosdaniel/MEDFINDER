// Wires the identity services together with their real dependencies (composition).
// Tests can swap the email sender with setEmailSender().
import { db } from '../../db.js';
import { config } from '../../config.js';
import { bus } from '../../core/events.js';
import { createEmailSender } from '../../adapters/email/index.js';
import { createSmsSender } from '../../adapters/sms/index.js';
import { createIdentityRepo } from './identity.repository.js';
import { createCodeService } from './codes.service.js';
import { createLockout } from './lockout.service.js';
import { createSessions } from './sessions.service.js';
import { createTotp } from './totp.service.js';

const repo = createIdentityRepo(db);
const sms = createSmsSender(config);
let email = createEmailSender(config);

export const identity = {
  repo,
  sessions: createSessions({ repo, config, bus }),
  lockout: createLockout({ repo, bus }),
  totp: createTotp({ repo, config, bus }),
  codes: null,
  get email() { return email; },
};
const buildCodes = () => { identity.codes = createCodeService({ repo, email, sms, config, bus }); };
buildCodes();

/** Replace the email sender (tests, or a provider switch at runtime). */
export function setEmailSender(sender) { email = sender; buildCodes(); }

/** A readable device label from the request ("MedFinder app", "Chrome on Windows"). */
export function deviceLabel(req) {
  const app = req.get('x-medfinder-client');
  if (app) return String(app).slice(0, 60);
  const ua = req.get('user-agent') || '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : /okhttp|Expo|ReactNative/i.test(ua) ? 'MedFinder app' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}
