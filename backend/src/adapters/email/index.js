// Email adapter (Adapter + Factory). Every provider exposes the same interface:
//   { name, send({ to, subject, text, html }) }
// so swapping Brevo for SMTP (or adding another provider) never touches callers.
import { brevoSender } from './brevo.js';
import { smtpSender } from './smtp.js';
import { consoleSender } from './console.js';

export function createEmailSender(config, { fetch = globalThis.fetch } = {}) {
  const e = config.email;
  if (e.provider === 'brevo') return brevoSender({ apiKey: e.brevoKey, from: e.from, fetch });
  if (e.provider === 'smtp') return smtpSender({ ...e.smtp, from: e.from || e.smtp.user });
  return consoleSender({ isProd: config.isProd });
}

/** The verification-code email. */
export function codeMessage(code) {
  const text = `Your MedFinder code is ${code}. It expires in 10 minutes. If you didn't ask for this, ignore this email.`;
  return {
    subject: `${code} is your MedFinder code`,
    text,
    html: `<div style="font-family:Arial,sans-serif;font-size:16px;color:#1b2620">
<p>Your MedFinder code is</p><p style="font-size:30px;font-weight:bold;letter-spacing:6px">${code}</p>
<p>It expires in 10 minutes. If you didn't ask for this, ignore this email.</p>
<p style="color:#6b7a72;font-size:13px">MedFinder Ghana</p></div>`,
  };
}
