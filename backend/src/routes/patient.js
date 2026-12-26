// Patient accounts (sign up, OTP verification, login that is remembered),
// orders, notifications, restock alerts and complaints.
import { Router } from 'express';
import { pushDeviceRoutes } from '../modules/push/push.routes.js';
import crypto from 'node:crypto';
import { db, tx } from '../db.js';
import { config } from '../config.js';
import { checkPassword, requireAuth, rateLimit } from '../lib/auth.js';
import { validate, normalizePhone, PHONE_RE, EMAIL_RE, bad, notFound, HttpError, distanceKm } from '../lib/http.js';
import { notify } from '../lib/notify.js';
import { VISIBLE } from './public.js';
import { serializeOrder, loadOrder, loadOrders, announceOrder } from './orders-common.js';
import { imageUpload, saveImage, deleteImage } from '../lib/images.js';
import { mergePrefs, readPrefs, PATIENT_PREFS } from '../lib/preferences.js';
import { patientAuthRoutes } from '../modules/identity/patient-auth.routes.js';
import { securityRoutes } from '../modules/identity/security.routes.js';
import { changePassword } from '../modules/identity/login.js';
import { identity } from '../modules/identity/index.js';
import { privacy } from '../modules/privacy/index.js';
import { privacyRoutes } from '../modules/privacy/privacy.routes.js';
import { POLICY_VERSION } from '../modules/privacy/policy-version.js';
import { chat as assistantChat } from '../lib/assistant.js';
import { prescriptionRoutes } from '../modules/prescriptions/prescriptions.routes.js';
import { patientInsuranceRoutes } from '../modules/insurance/insurance.routes.js';
import { insurance } from '../modules/insurance/index.js';
import { priceFor } from '../modules/pricing/index.js';
import { prescriptions } from '../modules/prescriptions/index.js';
import { payments } from '../modules/payments/index.js';
import { bus } from '../core/events.js';

const r = Router();

const flag = async (key) => !!(await db.get('SELECT enabled FROM feature_flags WHERE key = ?', key))?.enabled;

export function patientProfile(p) {
  return {
    id: p.id,
    firstName: p.first_name,
    lastName: p.last_name,
    phone: p.phone,
    email: p.email,
    age: p.age,
    address: p.address,
    lat: p.lat,
    lng: p.lng,
    phoneVerified: !!p.phone_verified,
    emailVerified: !!p.email_verified,
    emailMissing: !p.email,
    passwordWeak: !!p.password_weak,
    twoFactor: !!p.totp_enabled,
    consentNeeded: (p.consent_version ?? null) !== POLICY_VERSION,
    preferences: readPrefs(p.preferences, PATIENT_PREFS),
    createdAt: p.created_at,
    avatarImageId: p.avatar_image_id ?? null,
  };
}

// ---------- Auth (sign-up, sign-in, codes, 2FA) lives in the identity module ----------
r.use('/auth', patientAuthRoutes({
  patientProfile,
  onVerified: (p) => notify('patient', p.id, 'welcome', `Welcome to MedFinder, ${p.first_name}!`, 'Search for any medicine to see which pharmacies near you have it in stock.'),
}));

// ---------- Everything below needs a signed-in patient ----------
r.use(requireAuth('patient'));
r.use('/security', securityRoutes('patient'));
r.use('/push', pushDeviceRoutes('patient'));
r.use('/privacy', privacyRoutes('patient'));
r.use('/prescriptions', prescriptionRoutes());
r.use('/insurance', patientInsuranceRoutes());

const me = async (req) => (await db.get('SELECT * FROM patients WHERE id = ?', req.user.id));

r.get('/me', async (req, res) => res.json({ patient: patientProfile(await me(req)) }));

r.patch('/me', async (req, res) => {
  const body = { ...req.body, email: typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() || undefined : req.body?.email };
  const v = validate(body, {
    firstName: { max: 60 }, lastName: { max: 60 },
    email: { pattern: EMAIL_RE, message: 'must be a valid email' },
    age: { type: 'number', min: 1, max: 120, int: true },
    address: { max: 300 },
    lat: { type: 'number', min: -90, max: 90 }, lng: { type: 'number', min: -180, max: 180 },
    pushToken: { max: 300 },
  });
  const prefs = mergePrefs(readPrefs((await me(req)).preferences, PATIENT_PREFS), req.body.preferences, PATIENT_PREFS);
  if (prefs) await db.run('UPDATE patients SET preferences = ?::jsonb WHERE id = ?', JSON.stringify(prefs), req.user.id);
  const map = { firstName: 'first_name', lastName: 'last_name', email: 'email', age: 'age', address: 'address', lat: 'lat', lng: 'lng', pushToken: 'push_token' };
  const current = await me(req);
  // A new email address must be confirmed before it counts (it is used for codes and password resets).
  const emailChanged = v.email !== undefined && v.email !== current.email;
  if (emailChanged) {
    const taken = await identity.repo.findByEmail('patient', v.email);
    if (taken && taken.id !== current.id) throw new HttpError(409, 'Another account already uses this email');
  }
  const sets = Object.keys(v).filter((k) => map[k] && (k !== 'email' || emailChanged));
  if (sets.length) {
    (await db.run(`UPDATE patients SET ${sets.map((k) => `${map[k]} = ?`).join(', ')}${emailChanged ? ', email_verified = 0' : ''} WHERE id = ?`, ...sets.map((k) => v[k]), req.user.id));
  }
  let emailCodeSentTo;
  if (emailChanged) {
    ({ sentTo: emailCodeSentTo } = await identity.codes.issue({ accountType: 'patient', accountId: current.id, channel: 'email', destination: v.email, purpose: 'verify_email' }));
  }
  res.json({ patient: patientProfile(await me(req)), ...(emailCodeSentTo ? { emailCodeSentTo } : {}) });
});

// ---------- Saved addresses (home, work...) ----------
const addressOut = (a) => ({ id: a.id, label: a.label, address: a.address, lat: a.lat, lng: a.lng, isDefault: !!a.is_default });
const listAddresses = async (pid) => (await db.all('SELECT * FROM patient_addresses WHERE patient_id = ? ORDER BY is_default DESC, id', pid)).map(addressOut);
const addressRules = {
  label: { max: 40 }, address: { max: 300 },
  lat: { type: 'number', min: -90, max: 90 }, lng: { type: 'number', min: -180, max: 180 }, isDefault: { type: 'boolean' },
};
/** The default address also becomes the patient's main address, so Home and checkout use it. */
async function makeDefault(pid, id) {
  await db.run('UPDATE patient_addresses SET is_default = CASE WHEN id = ? THEN 1 ELSE 0 END WHERE patient_id = ?', id, pid);
  const a = await db.get('SELECT * FROM patient_addresses WHERE id = ?', id);
  await db.run('UPDATE patients SET address = ?, lat = COALESCE(?, lat), lng = COALESCE(?, lng) WHERE id = ?', a.address, a.lat, a.lng, pid);
}
r.get('/addresses', async (req, res) => res.json({ addresses: await listAddresses(req.user.id) }));
r.post('/addresses', async (req, res) => {
  const v = validate(req.body, { ...addressRules, label: { required: true, max: 40 }, address: { required: true, max: 300 } });
  const count = Number((await db.get('SELECT count(*) AS n FROM patient_addresses WHERE patient_id = ?', req.user.id)).n);
  if (count >= 10) throw bad('You can save up to 10 addresses');
  const { id } = await db.get('INSERT INTO patient_addresses (patient_id, label, address, lat, lng) VALUES (?, ?, ?, ?, ?) RETURNING id',
    req.user.id, v.label, v.address, v.lat ?? null, v.lng ?? null);
  if (v.isDefault || count === 0) await makeDefault(req.user.id, id);
  res.status(201).json({ addresses: await listAddresses(req.user.id), patient: patientProfile(await me(req)) });
});
r.patch('/addresses/:id', async (req, res) => {
  const a = await db.get('SELECT * FROM patient_addresses WHERE id = ? AND patient_id = ?', Number(req.params.id), req.user.id);
  if (!a) throw notFound('Address not found');
  const v = validate(req.body, addressRules);
  await db.run('UPDATE patient_addresses SET label = ?, address = ?, lat = ?, lng = ? WHERE id = ?',
    v.label ?? a.label, v.address ?? a.address, v.lat !== undefined ? v.lat : a.lat, v.lng !== undefined ? v.lng : a.lng, a.id);
  if (v.isDefault || a.is_default) await makeDefault(req.user.id, a.id);
  res.json({ addresses: await listAddresses(req.user.id), patient: patientProfile(await me(req)) });
});
r.delete('/addresses/:id', async (req, res) => {
  const a = await db.get('SELECT * FROM patient_addresses WHERE id = ? AND patient_id = ?', Number(req.params.id), req.user.id);
  if (!a) throw notFound('Address not found');
  await db.run('DELETE FROM patient_addresses WHERE id = ?', a.id);
  if (a.is_default) {
    const next = await db.get('SELECT id FROM patient_addresses WHERE patient_id = ? ORDER BY id LIMIT 1', req.user.id);
    if (next) await makeDefault(req.user.id, next.id);
  }
  res.json({ addresses: await listAddresses(req.user.id), patient: patientProfile(await me(req)) });
});

// ---------- Profile picture ----------
r.post('/me/avatar', imageUpload.single('image'), async (req, res) => {
  const p = await me(req);
  const id = await saveImage(req.file, 'patient_avatar', p.id, { preset: 'square', oldId: p.avatar_image_id });
  (await db.run('UPDATE patients SET avatar_image_id = ? WHERE id = ?', id, p.id));
  res.json({ patient: patientProfile(await me(req)) });
});
r.delete('/me/avatar', async (req, res) => {
  const p = await me(req);
  await deleteImage(p.avatar_image_id);
  (await db.run('UPDATE patients SET avatar_image_id = NULL WHERE id = ?', p.id));
  res.json({ patient: patientProfile(await me(req)) });
});

r.post('/me/password', rateLimit({ max: 10, windowMs: 15 * 60_000 }), async (req, res) => {
  await changePassword('patient', req, req.body?.currentPassword, req.body?.newPassword);
  res.json({ ok: true });
});

r.delete('/me', rateLimit({ max: 10, windowMs: 15 * 60_000 }), async (req, res) => {
  const p = await me(req);
  if (!(await checkPassword(String(req.body?.password || ''), p.password_hash))) throw bad('Password is incorrect');
  const open = (await db.get(`SELECT COUNT(*) AS n FROM orders WHERE patient_id = ? AND status IN ('pending','accepted','preparing','ready','out_for_delivery')`, p.id)).n;
  if (open) throw bad('You have orders in progress. Cancel or complete them before deleting your account.');
  await privacy.deletePatient(p, { ip: req.ip });
  res.json({ ok: true });
});

// ---------- Orders ----------
r.post('/orders', async (req, res) => {
  if (await flag('maintenance_mode')) throw new HttpError(503, 'MedFinder is under maintenance. Ordering is paused for a short while.');
  const v = validate(req.body, {
    pharmacyId: { required: true, type: 'number', int: true },
    method: { required: true, enum: ['pickup', 'delivery'] },
    deliveryAddress: { max: 300 },
    deliveryLat: { type: 'number' }, deliveryLng: { type: 'number' },
    paymentMethod: { enum: ['cash', 'momo', 'online'], default: 'cash' },
    note: { max: 500 },
    prescriptionId: { type: 'number', int: true },
    recipientName: { max: 60 }, recipientPhone: { max: 30 },
  });
  // Ordering for someone else: both their name and a Ghana phone number, or neither.
  const rName = v.recipientName?.trim() || null;
  let rPhone = v.recipientPhone?.trim() || null;
  if (!!rName !== !!rPhone) throw bad('Enter their name and phone number');
  if (rName && rName.length < 2) throw bad('Enter their name and phone number');
  if (rPhone) { rPhone = normalizePhone(rPhone); if (!PHONE_RE.test(rPhone)) throw bad('Enter a valid Ghana phone number for them'); }
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!items.length) throw bad('Add at least one medicine to your order');
  if (items.length > 30) throw bad('Too many items in one order');

  const pharmacy = (await db.get(`SELECT p.* FROM pharmacies p WHERE p.id = ? AND ${VISIBLE}`, v.pharmacyId));
  if (!pharmacy) throw notFound('This pharmacy is not available right now');
  if (v.method === 'delivery') {
    if (!await flag('delivery')) throw bad('Delivery is not available at the moment. Choose pickup.');
    if (!pharmacy.offers_delivery) throw bad(`${pharmacy.name} does not offer delivery. Choose pickup.`);
    if (!v.deliveryAddress) throw bad('Enter a delivery address');
    // Delivery area: straight-line distance from the pharmacy; skipped without a pin, a pharmacy location or a radius.
    const radius = Number(pharmacy.delivery_radius_km) || 0;
    if (radius > 0 && v.deliveryLat != null && v.deliveryLng != null && pharmacy.lat != null && pharmacy.lng != null) {
      const d = distanceKm(pharmacy.lat, pharmacy.lng, v.deliveryLat, v.deliveryLng);
      if (d > radius) throw bad(`${pharmacy.name} doesn't deliver that far (${Math.round(d)} km away, it delivers up to ${radius} km). Choose pickup or another pharmacy.`);
    }
  }
  if (v.paymentMethod === 'momo' && !await flag('momo_payments')) throw bad('Mobile Money is not available right now. Choose cash.');
  await payments.checkOrderPayment(pharmacy, v.method, v.paymentMethod);
  const online = v.paymentMethod === 'online';
  // A prescription is optional; if one is attached it must be the patient's own.
  if (v.prescriptionId != null && !(await prescriptions.get(req.user.id, v.prescriptionId))) throw bad('Prescription not found. Choose another or order without one.');

  const insured = await insurance.isInsured(req.user.id);
  const order = await tx(async () => {
    const lines = [];
    for (const it of items) {
      const qty = Math.round(Number(it.quantity));
      if (!Number.isFinite(qty) || qty < 1 || qty > 100) throw bad('Each quantity must be between 1 and 100');
      const inv = (await db.get(`SELECT i.*, m.name, m.strength, m.requires_prescription FROM inventory i JOIN medicines m ON m.id = i.medicine_id WHERE i.pharmacy_id = ? AND i.medicine_id = ?`, pharmacy.id, Number(it.medicineId)));
      if (!inv) throw bad('One of the medicines is not sold at this pharmacy');
      if (inv.quantity < qty) throw bad(`Only ${inv.quantity} of ${inv.name} ${inv.strength} left at ${pharmacy.name}`);
      lines.push({ inv, qty, p: priceFor(inv, { insured }) });
    }
    const subtotal = Math.round(lines.reduce((s, l) => s + l.p.price * l.qty, 0) * 100) / 100;
    const fee = v.method === 'delivery' ? pharmacy.delivery_fee : 0;
    const code = `MF-${Date.now().toString(36).toUpperCase().slice(-5)}${crypto.randomInt(10, 99)}`;
    const rxStatus = lines.some((l) => l.inv.requires_prescription) ? 'pending' : 'none';
    const id = Number((await db.get(`INSERT INTO orders (status, code, patient_id, pharmacy_id, method, delivery_address, delivery_lat, delivery_lng, payment_method, subtotal, delivery_fee, total, note, prescription_id, rx_status, recipient_name, recipient_phone)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`, online ? 'awaiting_payment' : 'pending', code, req.user.id, pharmacy.id, v.method, v.deliveryAddress ?? null,
      v.deliveryLat ?? null, v.deliveryLng ?? null, v.paymentMethod, subtotal, fee, subtotal + fee, v.note ?? null, v.prescriptionId ?? null, rxStatus, rName, rPhone)).id);
    for (const l of lines) {
      await db.run('INSERT INTO order_items (order_id, medicine_id, name, strength, unit_price, list_price, price_tag, quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        id, l.inv.medicine_id, l.inv.name, l.inv.strength, l.p.price, l.p.was, l.p.tag, l.qty);
    }
    if (online) await db.run(`INSERT INTO order_events (order_id, status, note) VALUES (?, 'awaiting_payment', 'Waiting for payment')`, id);
    else await db.run(`INSERT INTO order_events (order_id, status, note) VALUES (?, 'pending', 'Order placed')`, id);
    return { id, code, total: subtotal + fee };
  });

  // An order paid in the app reaches the pharmacy only once it is paid.
  if (!online) await announceOrder(order.id);
  res.status(201).json({ order: serializeOrder(await loadOrder(order.id), { forPatient: true }) });
});

// ---------- Paying in the app ----------
r.get('/payments/options', async (req, res) => {
  const pharmacy = await db.get(`SELECT p.* FROM pharmacies p WHERE p.id = ? AND ${VISIBLE}`, Number(req.query.pharmacyId));
  if (!pharmacy) throw notFound('This pharmacy is not available right now');
  res.json(await payments.options({ pharmacy, method: req.query.method === 'delivery' ? 'delivery' : 'pickup' }));
});
r.post('/orders/:id/pay', async (req, res) => {
  const order = await payments.getOrderFor(req.user.id, Number(req.params.id));
  const out = await payments.start({ order, patient: await me(req), returnTo: req.body?.returnTo, baseUrl: `${req.protocol}://${req.get('host')}` });
  res.json({ url: out.url });
});
r.post('/orders/:id/pay/verify', async (req, res) => {
  const order = await payments.getOrderFor(req.user.id, Number(req.params.id));
  await payments.verifyLatest(order.id);
  res.json({ order: serializeOrder(await loadOrder(order.id), { forPatient: true }) });
});

r.get('/orders', async (req, res) => {
  const rows = (await db.all('SELECT id FROM orders WHERE patient_id = ? ORDER BY id DESC LIMIT 100', req.user.id));
  res.json({ orders: (await loadOrders(rows.map((o) => o.id))).map((o) => serializeOrder(o, { forPatient: true })) });
});

r.get('/orders/:id', async (req, res) => {
  const o = await loadOrder(Number(req.params.id));
  if (!o || o.patient_id !== req.user.id) throw notFound('Order not found');
  res.json({ order: serializeOrder(o, { forPatient: true }) });
});

r.post('/orders/:id/cancel', async (req, res) => {
  const o = await loadOrder(Number(req.params.id));
  if (!o || o.patient_id !== req.user.id) throw notFound('Order not found');
  if (!['awaiting_payment', 'pending', 'accepted'].includes(o.status)) throw bad('This order is already being prepared and can no longer be cancelled. Please call the pharmacy.');
  await tx(async () => {
    if (o.status === 'accepted') {
      // stock was reserved on accept, give it back
      for (const it of o.items) (await db.run('UPDATE inventory SET quantity = quantity + ? WHERE pharmacy_id = ? AND medicine_id = ?', it.quantity, o.pharmacy_id, it.medicine_id));
    }
    (await db.run(`UPDATE orders SET status = 'cancelled', updated_at = now() WHERE id = ?`, o.id));
    (await db.run(`INSERT INTO order_events (order_id, status, note) VALUES (?, 'cancelled', ?)`, o.id, 'Cancelled by patient'));
  });
  if (o.status !== 'awaiting_payment') await notify('pharmacy', o.pharmacy_id, 'order_cancelled', `Order ${o.code} cancelled`, 'The patient cancelled this order.', { orderId: o.id });
  await bus.emit('order.cancelled', { orderId: o.id });
  res.json({ order: serializeOrder(await loadOrder(o.id), { forPatient: true }) });
});

// ---------- Notifications ----------
r.get('/notifications', async (req, res) => {
  const list = (await db.all(`SELECT id, type, title, body, data, read, created_at AS "createdAt" FROM notifications WHERE recipient_type = 'patient' AND recipient_id = ? ORDER BY id DESC LIMIT 50`, req.user.id));
  const unread = list.filter((n) => !n.read).length;
  res.json({ unread, notifications: list.map((n) => ({ ...n, read: !!n.read, data: n.data ? JSON.parse(n.data) : null })) });
});
r.post('/notifications/read', async (req, res) => {
  (await db.run(`UPDATE notifications SET read = 1 WHERE recipient_type = 'patient' AND recipient_id = ?`, req.user.id));
  res.json({ ok: true });
});

// ---------- Restock alerts ----------
r.get('/restock-alerts', async (req, res) => {
  res.json({ alerts: (await db.all(`SELECT ra.id, ra.created_at AS "createdAt", ra.notified_at AS "notifiedAt", m.id AS "medicineId", m.name, m.strength FROM restock_alerts ra JOIN medicines m ON m.id = ra.medicine_id WHERE ra.patient_id = ? ORDER BY ra.id DESC`, req.user.id)) });
});
r.post('/restock-alerts', async (req, res) => {
  if (!await flag('restock_alerts')) throw bad('Restock alerts are not available right now');
  const medicineId = Number(req.body?.medicineId);
  if (!(await db.get('SELECT id FROM medicines WHERE id = ?', medicineId))) throw notFound('Medicine not found');
  (await db.run(`INSERT INTO restock_alerts (patient_id, medicine_id) VALUES (?, ?) ON CONFLICT(patient_id, medicine_id) DO UPDATE SET notified_at = NULL, created_at = now()`, req.user.id, medicineId));
  res.status(201).json({ ok: true });
});
r.delete('/restock-alerts/:id', async (req, res) => {
  (await db.run('DELETE FROM restock_alerts WHERE id = ? AND patient_id = ?', Number(req.params.id), req.user.id));
  res.json({ ok: true });
});

// ---------- Recent searches & favourites ----------
r.get('/recent-searches', async (req, res) => {
  res.json({ searches: (await db.all('SELECT query FROM recent_searches WHERE patient_id = ? ORDER BY id DESC LIMIT 8', req.user.id)).map((s) => s.query) });
});
r.delete('/recent-searches', async (req, res) => {
  (await db.run('DELETE FROM recent_searches WHERE patient_id = ?', req.user.id));
  res.json({ ok: true });
});
r.get('/favorites', async (req, res) => {
  res.json({ pharmacyIds: (await db.all('SELECT pharmacy_id FROM favorites WHERE patient_id = ?', req.user.id)).map((f) => f.pharmacy_id) });
});
r.put('/favorites/:pharmacyId', async (req, res) => {
  (await db.run('INSERT INTO favorites (patient_id, pharmacy_id) VALUES (?, ?) ON CONFLICT DO NOTHING', req.user.id, Number(req.params.pharmacyId)));
  res.json({ ok: true });
});
r.delete('/favorites/:pharmacyId', async (req, res) => {
  (await db.run('DELETE FROM favorites WHERE patient_id = ? AND pharmacy_id = ?', req.user.id, Number(req.params.pharmacyId)));
  res.json({ ok: true });
});

// ---------- Complaints ----------
r.post('/complaints', async (req, res) => {
  if (!await flag('complaints')) throw bad('Reporting is not available right now');
  const v = validate(req.body, {
    pharmacyId: { required: true, type: 'number', int: true },
    orderId: { type: 'number', int: true },
    subject: { required: true, max: 150 },
    details: { required: true, min: 10, max: 2000 },
  });
  if (!(await db.get('SELECT id FROM pharmacies WHERE id = ?', v.pharmacyId))) throw notFound('Pharmacy not found');
  const id = Number((await db.get('INSERT INTO complaints (patient_id, pharmacy_id, order_id, subject, details) VALUES (?, ?, ?, ?, ?) RETURNING id', req.user.id, v.pharmacyId, v.orderId ?? null, v.subject, v.details)).id);
  res.status(201).json({ id, message: 'Thanks. Our team will look into this.' });
});

// ---------- Health assistant (AI chat) ----------
const ASSIST_WINDOW_MS = 10 * 60_000;
const ASSIST_MAX = 30; // messages per patient per 10 minutes
const assistUse = new Map();

r.post('/assistant/chat', async (req, res) => {
  const flag = await db.get(`SELECT enabled FROM feature_flags WHERE key = 'health_assistant'`);
  if (flag && !flag.enabled) throw new HttpError(403, 'The health assistant is switched off right now.');

  const now = Date.now();
  const use = (assistUse.get(req.user.id) || []).filter((t) => now - t < ASSIST_WINDOW_MS);
  if (use.length >= ASSIST_MAX) throw new HttpError(429, 'You have sent a lot of messages. Please wait a few minutes and try again.');
  use.push(now); assistUse.set(req.user.id, use);

  // The app keeps the conversation and sends the recent turns each time.
  const raw = Array.isArray(req.body?.messages) ? req.body.messages.slice(-20) : [];
  const history = raw
    .filter((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role, content: m.content.trim().slice(0, 2000) }));
  while (history.length && history[0].role !== 'user') history.shift();
  if (!history.length || history[history.length - 1].role !== 'user') throw bad('Send a message to the assistant');

  const p = await me(req);
  const lat = Number(req.body?.lat); const lng = Number(req.body?.lng);
  const here = Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng) ? { lat, lng } : (p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null);
  try {
    res.json(await assistantChat({ history, patient: { firstName: p.first_name, age: p.age }, here }));
  } catch (e) {
    if (e.notConfigured) throw new HttpError(503, e.message);
    console.error('Health assistant error:', e.status || '', e.message);
    // Short, patient-friendly messages; the provider's raw error stays in the server log.
    if (e.status === 429) throw new HttpError(503, 'The health assistant has reached its limit for now. Please try again later.');
    if (e.status === 503 || e.status === 529 || /timeout|timed out|abort/i.test(e.message || '')) throw new HttpError(503, 'The health assistant is busy right now. Please try again in a minute.');
    throw new HttpError(502, 'The health assistant is unavailable right now. Please try again in a moment.');
  }
});

export default r;
