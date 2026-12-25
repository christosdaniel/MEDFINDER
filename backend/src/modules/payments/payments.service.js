// Paying in the app. The order becomes paid only once our server has checked the payment with
// the gateway and the amount and currency match; the same confirmation arriving several times
// (webhook, return page, the app's verify call) changes the order once.
import { bad, notFound, HttpError } from '../../lib/http.js';

const money = (n) => `GH₵ ${Number(n).toFixed(2)}`;

export function createPaymentService({ repo, db, tx, getGateway, bus, identity, getSetting, config, payouts, announceOrder }) {
  const flag = async (key) => !!(await db.get('SELECT enabled FROM feature_flags WHERE key = ?', key))?.enabled;

  async function onlineAvailable(pharmacyId) {
    return (await flag('online_payments')) && !!getGateway() && !!(await payouts.subaccountFor(pharmacyId));
  }

  /** Where the patient may be sent back after paying: the app, or a web origin we serve. */
  function isAllowedReturn(u) {
    if (typeof u !== 'string' || !u || u.length > 500) return false;
    if (/^(medfinder|exp):\/\//.test(u)) return true;
    try {
      const url = new URL(u);
      if (!/^https?:$/.test(url.protocol)) return false;
      if (!config.isProd && ['localhost', '127.0.0.1'].includes(url.hostname)) return true;
      return config.corsOrigins.filter((o) => o !== '*').includes(url.origin);
    } catch { return false; }
  }

  const service = {
    onlineAvailable,
    isAllowedReturn,

    async options({ pharmacy, method }) {
      const delivery = method === 'delivery';
      return { online: await onlineAvailable(pharmacy.id), cash: !delivery || pharmacy.rider_collects_cash !== 0, cashText: delivery ? 'Pay on delivery' : 'Pay at pickup' };
    },

    /** Called when an order is placed: is this way of paying allowed here? */
    async checkOrderPayment(pharmacy, method, paymentMethod) {
      if (paymentMethod === 'online') {
        if (!(await onlineAvailable(pharmacy.id))) throw bad("Paying in the app isn't available for this pharmacy. Choose cash.");
      } else if (paymentMethod === 'cash' && method === 'delivery' && pharmacy.rider_collects_cash === 0) {
        throw bad(`${pharmacy.name} doesn't collect cash on delivery. Pay in the app or choose pickup.`);
      }
    },

    /** Starts a payment attempt for an order waiting for payment; returns the gateway's page. */
    async start({ order, patient, returnTo, baseUrl }) {
      if (order.status !== 'awaiting_payment') throw bad('This order is already paid or closed');
      if (!isAllowedReturn(returnTo)) throw bad('Invalid return address');
      const g = getGateway();
      if (!g || !(await flag('online_payments'))) throw new HttpError(503, "Paying in the app isn't available right now. Cancel this order and choose cash.");
      const subaccount = await payouts.subaccountFor(order.pharmacy_id);
      if (!subaccount) throw bad("Paying in the app isn't available for this pharmacy. Choose cash.");
      if (!patient.email) throw bad('Add an email address to your profile to pay in the app.');
      const reference = `${order.code}-${(await repo.countForOrder(order.id)) + 1}`;
      const amount = Math.round(Number(order.total) * 100);
      await repo.insert({ orderId: order.id, reference, amount, commission: Number(await getSetting('commission_percent') || 0), returnTo });
      // Only the amount, our reference, the email and the order id go to the gateway.
      const { url } = await g.initialize({ amount, email: patient.email, reference, subaccount, callbackUrl: `${baseUrl}/api/payments/return`, metadata: { orderId: order.id } });
      return { url, reference };
    },

    /** Checks a payment with the gateway and applies it. Safe to call any number of times. */
    async confirm(reference) {
      const p = await repo.byReference(String(reference || ''));
      if (!p) return null;
      if (p.status === 'success') return p.order_id;
      const g = getGateway();
      if (!g) return p.order_id;
      const v = await g.verify(p.reference);
      if (v.status !== 'success') {
        if (['failed', 'abandoned', 'reversed'].includes(v.status)) await repo.setStatus(p.reference, 'failed');
        return p.order_id;
      }
      if (Number(v.amount) !== p.amount_pesewas || v.currency !== p.currency) {
        if (p.status !== 'mismatch') {
          await repo.setStatus(p.reference, 'mismatch');
          await bus.emit('payment.mismatch', { actorType: 'system', actorId: null, target: `order:${p.order_id}`, details: { reference: p.reference, expected: p.amount_pesewas, got: v.amount, currency: v.currency } });
          console.error(`Payment ${p.reference}: amount or currency does not match the order`);
        }
        return p.order_id;
      }
      const won = await repo.markSuccess(p.reference, { channel: v.channel, fee: v.fees, paidAt: v.paidAt });
      if (!won) return p.order_id; // someone else applied it already
      const set = `payment_status = 'paid', payment_method = 'online', paid_at = ?::timestamptz, payment_channel = ?, payment_reference = ?, updated_at = now()`;
      const vals = [won.paid_at, won.channel, won.reference];
      const moved = await tx(async () => {
        const row = await db.get(`UPDATE orders SET status = 'pending', ${set} WHERE id = ? AND status = 'awaiting_payment' RETURNING id`, ...vals, p.order_id);
        if (row) await db.run(`INSERT INTO order_events (order_id, status, note) VALUES (?, 'pending', 'Paid in the app')`, p.order_id);
        else await db.run(`UPDATE orders SET ${set} WHERE id = ?`, ...vals, p.order_id);
        return !!row;
      });
      await bus.emit('payment.confirmed', { actorType: 'system', actorId: null, target: `order:${p.order_id}`, details: { reference: p.reference, amount: p.amount_pesewas, channel: won.channel } });
      if (moved) {
        await announceOrder(p.order_id, { paid: true });
        await service.sendReceipt(p.order_id, won).catch((e) => console.error('Receipt email failed:', e.message));
      } else {
        // Paid after the order expired or was cancelled: give the money back.
        await bus.emit('order.cancelled', { orderId: p.order_id });
      }
      return p.order_id;
    },

    async sendReceipt(orderId, payment) {
      const o = await db.get(`SELECT o.code, ph.name AS pharmacy, pt.email FROM orders o JOIN pharmacies ph ON ph.id = o.pharmacy_id JOIN patients pt ON pt.id = o.patient_id WHERE o.id = ?`, orderId);
      if (!o?.email) return;
      const how = payment.channel === 'card' ? 'card' : 'Mobile Money';
      const text = `Payment received: ${money(payment.amount_pesewas / 100)} for order ${o.code} at ${o.pharmacy}. Paid by ${how}. Reference ${payment.reference}. Thank you for using MedFinder.`;
      await identity.email.send({ to: o.email, subject: `MedFinder receipt for order ${o.code}`, text, html: `<p style="font-family:Arial,sans-serif">${text}</p>` });
    },

    /** The app's "I'm back from the payment page" call. */
    async verifyLatest(orderId) {
      const p = await repo.latestForOrder(orderId);
      if (p) await service.confirm(p.reference);
    },

    async returnTarget(reference) {
      await service.confirm(reference).catch((e) => console.error('Payment confirm on return failed:', e.message));
      return (await repo.byReference(String(reference || '')))?.return_to || null;
    },

    async handleWebhook(rawBody, signature, { onRefund } = {}) {
      const g = getGateway();
      if (!g || !g.checkSignature(rawBody, signature)) throw new HttpError(401, 'Invalid signature');
      let evt;
      try { evt = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody)); } catch { throw bad('Invalid JSON body'); }
      const ref = evt?.data?.reference || evt?.data?.transaction_reference;
      if (evt?.event === 'charge.success') await service.confirm(ref);
      else if (/^refund\./.test(evt?.event || '') && onRefund) await onRefund(evt.event, evt.data);
    },

    async getOrderFor(patientId, orderId) {
      const o = await db.get('SELECT * FROM orders WHERE id = ? AND patient_id = ?', orderId, patientId);
      if (!o) throw notFound('Order not found');
      return o;
    },
  };
  return service;
}
