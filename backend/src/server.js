import { createApp } from './app.js';
import { config } from './config.js';
import { ensureAdmin, seedDemo } from './seed.js';
import { closeDb, db, dbReady } from './db.js';
import { enqueuePhotoLookup } from './lib/photoLookup.js';
import { startRetention } from './modules/privacy/retention.js';
import { startPaymentJobs } from './modules/payments/jobs.js';

await dbReady;
console.log(`Database: ${db.kind === 'postgres' ? 'PostgreSQL (DATABASE_URL)' : 'embedded PGlite (local)'}`);
if (db.kind !== 'postgres' && process.env.NODE_ENV === 'production') {
  console.warn('WARNING: DATABASE_URL is not set, so accounts, stock and orders are kept in a temporary database\n' +
    'that is wiped every time the server restarts or redeploys. Set DATABASE_URL to the Supabase connection string.');
}
await ensureAdmin();
if (process.env.SEED_DEMO === 'true') await seedDemo();
startRetention(db);
startPaymentJobs(db);
const server = createApp().listen(config.port, async () => {
  console.log(`MedFinder API running on http://localhost:${config.port}/api`);
  // Fill in missing medicine photos in the background (slowly, to respect Wikimedia's limits).
  const missing = (await db.all('SELECT id FROM medicines WHERE image_id IS NULL')).map((m) => m.id);
  const n = await enqueuePhotoLookup(missing);
  if (n) console.log(`Looking up photos for ${n} medicines in the background`);
});

// Close the database cleanly on stop (Render sends SIGTERM on every deploy). The embedded
// local database can be damaged if the process dies in the middle of a write.
let stopping = false;
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    server.close();
    closeDb().catch(() => {}).finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
