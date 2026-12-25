// Kept for existing callers; new code uses adapters/sms.
import { config } from '../config.js';
import { createSmsSender } from '../adapters/sms/index.js';

const sms = createSmsSender(config);
export const sendSms = async (to, message) => { await sms.send({ to, text: message }); return sms.available; };
