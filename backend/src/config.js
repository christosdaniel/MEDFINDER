import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isProd = process.env.NODE_ENV === 'production';

if (isProd && (process.env.JWT_SECRET || '').length < 32) {
  throw new Error('JWT_SECRET must be set to at least 32 random characters in production');
}
const corsOrigins = (process.env.CORS_ORIGINS || '*').split(',').map((s) => s.trim()).filter(Boolean);
if (isProd && corsOrigins.includes('*')) {
  throw new Error('CORS_ORIGINS must list your app addresses in production ("*" is not allowed)');
}
const dataKey = process.env.DATA_ENCRYPTION_KEY ? Buffer.from(process.env.DATA_ENCRYPTION_KEY, 'base64') : null;
if (dataKey && dataKey.length !== 32) throw new Error('DATA_ENCRYPTION_KEY must be 32 random bytes, base64 encoded');

export const config = {
  isProd,
  port: Number(process.env.PORT || 4000),
  jwtSecret: process.env.JWT_SECRET || 'dev-only-change-me',
  // Supabase / Postgres connection string. When empty, an embedded Postgres (PGlite) is used.
  databaseUrl: process.env.DATABASE_URL || '',
  // Where PGlite keeps its data locally; 'memory://' for a throwaway database (tests).
  pgliteDir: process.env.PGLITE_DIR || path.join(root, 'data', 'pglite'),
  // Comma separated list; "*" allows any origin (fine for local development).
  corsOrigins,
  // Outside production the code is returned in the API response so you can test without email/SMS.
  // Production never returns codes, whatever EXPOSE_DEV_OTP says.
  exposeDevOtp: !isProd && process.env.EXPOSE_DEV_OTP !== 'false',
  // Key for encrypting private files and 2FA secrets (32 bytes, base64).
  dataKey,
  // Set to true once the AI assistant runs on a paid plan that doesn't train on your data.
  // Public site with the privacy policy and terms.
  siteUrl: (process.env.SITE_URL || 'https://christosdaniel.github.io/MEDFINDER').replace(/\/$/, ''),
  aiNoTraining: process.env.AI_NO_TRAINING === 'true',
  email: {
    provider: process.env.EMAIL_PROVIDER || (process.env.BREVO_API_KEY ? 'brevo' : process.env.SMTP_HOST ? 'smtp' : 'console'),
    brevoKey: process.env.BREVO_API_KEY || '',
    from: process.env.EMAIL_FROM || '',
    smtp: { host: process.env.SMTP_HOST || '', port: Number(process.env.SMTP_PORT || 587), user: process.env.SMTP_USER || '', pass: process.env.SMTP_PASS || '' },
  },
  admin: {
    email: process.env.ADMIN_EMAIL || 'admin@medfinder.gh',
    password: process.env.ADMIN_PASSWORD || 'Admin@123',
    name: process.env.ADMIN_NAME || 'MedFinder Admin',
  },
  sms: {
    // Plug in an SMS provider (e.g. Hubtel, Arkesel, Twilio) in lib/sms.js
    provider: process.env.SMS_PROVIDER || 'console',
  },
};
