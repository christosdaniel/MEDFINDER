// Background jobs for payments: cancel orders nobody paid for within 30 minutes.
import { notify } from '../../lib/notify.js';

export async function expireUnpaid(db) {
  const rows = await db.all(`UPDATE orders SET status = 'cancelled', updated_at = now()
    WHERE status = 'awaiting_payment' AND created_at < now() - interval '30 minutes' RETURNING id, code, patient_id`);
  for (const o of rows) {
    await db.run(`INSERT INTO order_events (order_id, status, note) VALUES (?, 'cancelled', 'Not paid in time')`, o.id);
    await notify('patient', o.patient_id, 'order', `Order ${o.code} cancelled`, 'It was not paid within 30 minutes. You can order again any time.', { orderId: o.id });
  }
  return rows.length;
}

/** Runs the job now and every 5 minutes. */
export function startPaymentJobs(db, { every = 5 * 60 * 1000 } = {}) {
  const run = () => expireUnpaid(db).catch((e) => console.error('Payment expiry failed:', e.message));
  run();
  return setInterval(run, every).unref();
}
