// The pharmacist's decision on an order that contains a prescription medicine.
// checked: a prescription is attached and was checked · approved_without: none attached,
// the pharmacist approved anyway (e.g. will assess at pickup) · rejected: order cancelled.
import { db, tx } from '../../db.js';
import { bus } from '../../core/events.js';
import { bad } from '../../lib/http.js';
import { notify } from '../../lib/notify.js';
import { RX_REASONS } from '../../routes/orders-common.js';

export async function decidePrescription(o, { decision, reason, note }, { pharmacyId, ip }) {
  if (o.rx_status !== 'pending') throw bad(o.rx_status === 'none' ? 'This order has no prescription medicines' : 'A prescription decision was already recorded for this order');
  if (!['pending', 'accepted'].includes(o.status)) throw bad('This order is no longer open');
  const attached = !!o.prescription_id && !o.rx_deleted_at;
  if (decision === 'checked' && !attached) throw bad('No prescription is attached. Choose "Approve without prescription" or "Decline".');
  if (decision === 'approved_without' && attached) throw bad('A prescription is attached. Check it, then choose "Prescription checked".');
  if (!['checked', 'approved_without', 'rejected'].includes(decision)) throw bad('Choose a decision');
  let text = null;
  if (decision === 'rejected') {
    if (reason === 'other') {
      text = String(note || '').trim().slice(0, 300);
      if (!text) throw bad('Write a short reason for the patient');
    } else if (RX_REASONS[reason]) text = RX_REASONS[reason];
    else throw bad('Choose a reason');
  }
  await tx(async () => {
    await db.run(`UPDATE orders SET rx_status = ?, rx_reason = ?, rx_note = ?, rx_checked_at = now(), updated_at = now() WHERE id = ?`,
      decision, decision === 'rejected' ? reason : null, decision === 'rejected' && reason === 'other' ? text : null, o.id);
    if (decision === 'rejected') {
      if (o.status === 'accepted') {
        for (const it of o.items) await db.run('UPDATE inventory SET quantity = quantity + ? WHERE pharmacy_id = ? AND medicine_id = ?', it.quantity, o.pharmacy_id, it.medicine_id);
      }
      await db.run(`UPDATE orders SET status = 'cancelled', pharmacy_note = ?, updated_at = now() WHERE id = ?`, `Prescription declined: ${text}`, o.id);
      await db.run(`INSERT INTO order_events (order_id, status, note) VALUES (?, 'cancelled', ?)`, o.id, `Prescription declined: ${text}`);
    }
  });
  await bus.emit(`prescription.${decision}`, { actorType: 'pharmacy', actorId: pharmacyId, target: `order:${o.id}`, details: decision === 'rejected' ? { reason } : null, ip });
  if (decision === 'rejected') {
    await bus.emit('order.cancelled', { orderId: o.id });
    await notify('patient', o.patient_id, 'prescription_rejected', `Order ${o.code} declined`, `${o.pharmacy_name}: ${text}`, { orderId: o.id });
  } else {
    await notify('patient', o.patient_id, 'prescription_checked', `Prescription approved for ${o.code}`,
      decision === 'checked' ? `${o.pharmacy_name} checked your prescription.` : `${o.pharmacy_name}'s pharmacist approved your order.`, { orderId: o.id });
  }
}
