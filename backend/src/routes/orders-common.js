import { db } from '../db.js';
import { notify } from '../lib/notify.js';

export const ORDER_STATUS_TEXT = {
  awaiting_payment: 'Waiting for payment',
  pending: 'Waiting for pharmacy',
  accepted: 'Accepted',
  preparing: 'Being prepared',
  ready: 'Ready for pickup',
  out_for_delivery: 'On the way',
  completed: 'Completed',
  cancelled: 'Cancelled',
  rejected: 'Declined by pharmacy',
};

/** A pharmacy sees an order paid in the app only once it was paid (the order reached it). */
export const PHARMACY_SEES = `(orders.payment_method <> 'online' OR EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = orders.id AND e.status = 'pending'))`;
export const pharmacySees = (o) => o.payment_method !== 'online' || o.events.some((e) => e.status === 'pending');

/** Tell the pharmacy about a new order and confirm it to the patient. */
export async function announceOrder(orderId, { paid = false } = {}) {
  const o = await db.get(`SELECT o.*, p.name AS pharmacy_name, pt.first_name, pt.last_name FROM orders o JOIN pharmacies p ON p.id = o.pharmacy_id JOIN patients pt ON pt.id = o.patient_id WHERE o.id = ?`, orderId);
  await notify('pharmacy', o.pharmacy_id, 'new_order', `New order ${o.code}`,
    `${o.first_name} ${o.last_name} placed a ${o.method} order (GH₵ ${Number(o.total).toFixed(2)})${paid ? ', paid in the app' : ''}.`, { orderId: o.id });
  await notify('patient', o.patient_id, 'order', `Order ${o.code} placed`,
    paid ? `Payment received. ${o.pharmacy_name} will confirm your order shortly.` : `${o.pharmacy_name} will confirm your order shortly.`, { orderId: o.id });
}

/** Allowed next statuses for the pharmacy, by current status and method. */
export function nextStatuses(order) {
  switch (order.status) {
    case 'pending': return ['accepted', 'rejected'];
    case 'accepted': return ['preparing', order.method === 'delivery' ? 'out_for_delivery' : 'ready', 'cancelled'];
    case 'preparing': return [order.method === 'delivery' ? 'out_for_delivery' : 'ready', 'cancelled'];
    case 'ready': return ['completed'];
    case 'out_for_delivery': return ['completed'];
    default: return [];
  }
}

/** Load many orders (with items and timeline) in three queries, newest first. */
export async function loadOrders(ids) {
  if (!ids.length) return [];
  const orders = await db.all(`
    SELECT o.*, p.logo_image_id AS pharmacy_logo_image_id, pt.avatar_image_id AS patient_avatar_image_id, p.name AS pharmacy_name, p.phone AS pharmacy_phone, p.address AS pharmacy_address, p.area AS pharmacy_area,
           p.lat AS pharmacy_lat, p.lng AS pharmacy_lng,
           pt.first_name, pt.last_name, pt.phone AS patient_phone, pt.email AS patient_email, pt.address AS patient_address,
           rx.file_id AS rx_file_id, rx.mime AS rx_mime, rx.deleted_at AS rx_deleted_at
    FROM orders o JOIN pharmacies p ON p.id = o.pharmacy_id JOIN patients pt ON pt.id = o.patient_id
    LEFT JOIN prescriptions rx ON rx.id = o.prescription_id
    WHERE o.id = ANY(?::int[]) ORDER BY o.id DESC`, ids);
  const items = await db.all(`SELECT oi.*, COALESCE(i.image_id, m.image_id) AS image_id, m.requires_prescription FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    JOIN medicines m ON m.id = oi.medicine_id
    LEFT JOIN inventory i ON i.medicine_id = oi.medicine_id AND i.pharmacy_id = o.pharmacy_id
    WHERE oi.order_id = ANY(?::int[]) ORDER BY oi.id`, ids);
  const events = await db.all('SELECT order_id, status, note, created_at FROM order_events WHERE order_id = ANY(?::int[]) ORDER BY id', ids);
  for (const o of orders) {
    o.items = items.filter((it) => it.order_id === o.id);
    o.events = events.filter((e) => e.order_id === o.id);
  }
  return orders;
}

export async function loadOrder(id) {
  return (await loadOrders([Number(id)]))[0] || null;
}

export const RX_REASONS = {
  unreadable: "The prescription can't be read",
  expired: 'The prescription has expired',
  mismatch: "The prescription doesn't match the medicines ordered",
  needed: 'A prescription is needed for this medicine',
};

/** The prescription side of an order. The file is offered only while it still exists. */
export function serializeRx(o) {
  const deleted = !!o.prescription_id && !!o.rx_deleted_at;
  const hasFile = !!o.prescription_id && !deleted;
  // A decision still "pending" on an order that was declined or cancelled is moot: nothing to wait for.
  const closed = ['rejected', 'cancelled', 'completed'].includes(o.status);
  return {
    status: o.rx_status === 'pending' && closed ? 'none' : (o.rx_status || 'none'),
    reason: o.rx_reason ?? null,
    reasonText: o.rx_reason ? (RX_REASONS[o.rx_reason] || o.rx_note || null) : null,
    checkedAt: o.rx_checked_at ?? null,
    fileId: hasFile ? o.rx_file_id : null,
    mime: hasFile ? o.rx_mime : null,
    deleted,
  };
}

export function serializeOrder(o, { forPatient = false, forPharmacy = false } = {}) {
  const base = {
    id: o.id,
    code: o.code,
    status: o.status,
    statusText: ORDER_STATUS_TEXT[o.status] || o.status,
    method: o.method,
    deliveryAddress: o.delivery_address,
    deliveryLat: o.delivery_lat,
    deliveryLng: o.delivery_lng,
    recipient: o.recipient_name ? { name: o.recipient_name, phone: o.recipient_phone } : null,
    paymentMethod: o.payment_method,
    paymentStatus: o.payment_status,
    paidAt: o.paid_at ?? null,
    paymentChannel: o.payment_channel ?? null,
    paymentReference: o.payment_reference ?? null,
    refundStatus: { refund_pending: 'pending', refunded: 'refunded', refund_failed: 'failed' }[o.payment_status] ?? null,
    subtotal: o.subtotal,
    deliveryFee: o.delivery_fee,
    total: o.total,
    note: o.note,
    pharmacyNote: o.pharmacy_note,
    createdAt: o.created_at,
    updatedAt: o.updated_at,
    items: o.items.map((i) => ({ medicineId: i.medicine_id, name: i.name, strength: i.strength, unitPrice: i.unit_price, listPrice: i.list_price ?? null, priceTag: i.price_tag ?? null, quantity: i.quantity, imageId: i.image_id ?? null, requiresPrescription: !!i.requires_prescription })),
    rx: serializeRx(o),
    timeline: o.events.map((e) => ({ status: e.status, statusText: ORDER_STATUS_TEXT[e.status] || e.status, note: e.note, at: e.created_at })),
    pharmacy: { id: o.pharmacy_id, name: o.pharmacy_name, phone: o.pharmacy_phone, address: o.pharmacy_address, area: o.pharmacy_area, lat: o.pharmacy_lat, lng: o.pharmacy_lng, logoImageId: o.pharmacy_logo_image_id ?? null },
  };
  if (forPatient) base.canCancel = ['awaiting_payment', 'pending', 'accepted'].includes(o.status);
  if (forPharmacy || !forPatient) {
    base.patient = { id: o.patient_id, name: `${o.first_name} ${o.last_name}`, phone: o.patient_phone, email: o.patient_email, address: o.patient_address, avatarImageId: o.patient_avatar_image_id ?? null };
    base.nextStatuses = nextStatuses(o);
  }
  return base;
}
