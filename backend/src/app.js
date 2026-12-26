import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import { db } from './db.js';
import { identity } from './modules/identity/index.js';
import { bus } from './core/events.js';
import { registerAuditSubscribers } from './modules/audit/audit.subscribers.js';
import { createAuditRepo } from './modules/audit/audit.repository.js';
import { HttpError } from './lib/http.js';
import publicRoutes from './routes/public.js';
import patientRoutes from './routes/patient.js';
import pharmacyRoutes from './routes/pharmacy.js';
import adminRoutes from './routes/admin.js';
import syncRoutes from './routes/sync.js';
import { filesRoutes } from './modules/files/files.routes.js';
import { payments, paymentsRepo, getGateway } from './modules/payments/index.js';
import { paymentRoutes } from './modules/payments/payments.routes.js';
import { refunds } from './modules/payments/index.js';
import { places } from './modules/places/index.js';
import { placesRoutes } from './modules/places/places.routes.js';
import { pushPublicRoutes } from './modules/push/push.routes.js';

export function createApp() {
  registerAuditSubscribers(bus, createAuditRepo(db));
  const app = express();
  app.set('trust proxy', 1);
  app.use(cors({ origin: config.corsOrigins.includes('*') ? true : config.corsOrigins }));
  // Paystack's webhook is checked against the exact bytes it sent, so it needs the raw body.
  app.post('/api/payments/paystack/webhook', express.raw({ type: '*/*', limit: '200kb' }), async (req, res, next) => {
    try {
      await payments.handleWebhook(req.body, req.get('x-paystack-signature'), { onRefund: refunds.onWebhook });
      res.json({ ok: true });
    } catch (e) { next(e); }
  });
  app.use(express.json({ limit: '1mb' }));
  // Security headers. API responses are data, never pages: nothing may be framed or run scripts.
  // Images are loaded by the apps from another origin, hence cross-origin resource policy.
  app.use(helmet({
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  }));

  app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'medfinder-api', time: new Date().toISOString(),
    // 'postgres' = Supabase/DATABASE_URL (permanent); 'embedded' = temporary, wiped when the server restarts.
    database: db.kind === 'postgres' ? 'postgres' : 'embedded',
    // How sign-up codes are delivered: email | sms | console (local testing) | unavailable.
    codes: identity.codes.status() }));
  app.use('/api/push', pushPublicRoutes());
  app.use('/api', publicRoutes);
  app.use('/api/patient', patientRoutes);
  app.use('/api/pharmacy', pharmacyRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/sync', syncRoutes);
  app.use('/api/files', filesRoutes());
  app.use('/api/payments', paymentRoutes({ payments, repo: paymentsRepo, getGateway }));
  app.use('/api/places', placesRoutes({ places }));

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Endpoint not found')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err?.code === 'LIMIT_FILE_SIZE') err = new HttpError(400, 'File is too large. Photos can be up to 10 MB and stock files up to 25 MB.');
    if (err?.type === 'entity.parse.failed') err = new HttpError(400, 'Invalid JSON body');
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Something went wrong. Please try again.' : err.message, details: err.details });
  });
  return app;
}
