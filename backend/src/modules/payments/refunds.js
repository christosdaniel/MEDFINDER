// Refunds (Observer): when an order paid in the app closes without going ahead — declined,
// prescription declined, cancelled, or paid after it expired — the money goes back automatically.
const ORDER_STATUS = { pending: 'refund_pending', refunded: 'refunded', failed: 'refund_failed' };
export const REFUND_STARTED = 'Refund started. It can take a few days to reach your MoMo or card.';

export function createRefunds({ repo, db, getGateway, bus, notify }) {
  async function record(p, status) {
    await repo.setRefund(p.id, status);
    await db.run('UPDATE orders SET payment_status = ?, updated_at = now() WHERE id = ?', ORDER_STATUS[status], p.order_id);
  }
  return {
    async onOrderClosed(orderId) {
      const paid = await repo.successForOrder(orderId);
      if (!paid) return; // cash, or never paid
      const p = await repo.claimRefund(paid.id);
      if (!p) return; // already refunding
      const o = await db.get('SELECT code, patient_id FROM orders WHERE id = ?', orderId);
      let status;
      try {
        const g = getGateway();
        if (!g) throw new Error('No payment gateway configured');
        const r = await g.refund(p.reference);
        status = r.status === 'processed' ? 'refunded' : r.status === 'failed' ? 'failed' : 'pending';
      } catch (e) {
        console.error(`Refund for ${p.reference} failed:`, e.message);
        status = 'failed';
      }
      await record(p, status);
      const target = `order:${orderId}`;
      if (status === 'failed') {
        await bus.emit('payment.refund_failed', { actorType: 'system', actorId: null, target, details: { reference: p.reference } });
        await notify('patient', o.patient_id, 'refund', `Refund for ${o.code} in progress`, 'Your refund is in progress. MedFinder will make sure it reaches you.', { orderId });
      } else {
        await bus.emit('payment.refund_started', { actorType: 'system', actorId: null, target, details: { reference: p.reference, amount: p.amount_pesewas } });
        await notify('patient', o.patient_id, 'refund', `Refund for ${o.code}`, REFUND_STARTED, { orderId });
      }
    },

    /** Paystack's refund.processed / refund.failed events. */
    async onWebhook(event, data) {
      const ref = data?.transaction_reference || data?.transaction?.reference || data?.reference;
      const p = ref && await repo.byReference(String(ref));
      if (!p || !p.refund_status) return;
      if (event === 'refund.processed') await record(p, 'refunded');
      else if (event === 'refund.failed') {
        await record(p, 'failed');
        await bus.emit('payment.refund_failed', { actorType: 'system', actorId: null, target: `order:${p.order_id}`, details: { reference: p.reference } });
      }
    },
  };
}
