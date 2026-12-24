// Deletes data we no longer need (see the privacy policy's retention section).
export async function runRetention(db) {
  await db.run(`DELETE FROM verification_codes WHERE created_at < now() - interval '24 hours'`);
  await db.run(`DELETE FROM login_challenges WHERE expires_at < now() - interval '24 hours'`);
  await db.run(`DELETE FROM sessions WHERE revoked_at < now() - interval '30 days' OR expires_at < now() - interval '30 days'`);
  await db.run(`DELETE FROM audit_log WHERE created_at < now() - interval '12 months'`);
  await db.run(`DELETE FROM otp_codes WHERE expires_at < now() - interval '24 hours'`).catch(() => {}); // legacy table
}

/** Runs retention now and every 6 hours. */
export function startRetention(db, { every = 6 * 60 * 60 * 1000 } = {}) {
  const run = () => runRetention(db).catch((e) => console.error('Retention failed:', e.message));
  run();
  return setInterval(run, every).unref();
}
