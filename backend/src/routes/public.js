// Public endpoints used by the patient app (and anyone browsing):
// app config, home feed, medicine search, pharmacy directory.
import { Router } from 'express';
import { latestAndroidRelease } from '../lib/app-release.js';
import { POLICY_VERSION } from '../modules/privacy/policy-version.js';
import jwt from 'jsonwebtoken';
import { db, getSetting } from '../db.js';
import { config } from '../config.js';
import { distanceKm, notFound } from '../lib/http.js';
import { creditText } from '../lib/photoLookup.js';
import { priceFor } from '../modules/pricing/index.js';
import { insurance } from '../modules/insurance/index.js';

/** Price fields for one stock row, as this viewer would pay (see modules/pricing). */
const priced = (row, insured) => { const { price, was, tag, insuredPrice } = priceFor(row, { insured }); return { price, was, tag, insuredPrice }; };
const viewerInsured = (req) => insurance.isInsured(optionalPatient(req));

/** Lowest in-stock price per medicine, as this viewer would pay, at visible pharmacies. */
async function minPrices(medIds, insured) {
  const out = new Map();
  if (!medIds.length) return out;
  const rows = await db.all(`SELECT i.medicine_id, i.price, i.discount_kind, i.discount_value, i.discount_for, i.discount_ends_on
    FROM inventory i JOIN pharmacies p ON p.id = i.pharmacy_id WHERE i.quantity > 0 AND ${VISIBLE} AND i.medicine_id = ANY(?::int[])`, medIds);
  for (const r of rows) { const v = priceFor(r, { insured }).price; if (!out.has(r.medicine_id) || v < out.get(r.medicine_id)) out.set(r.medicine_id, v); }
  return out;
}

const r = Router();

// Only pharmacies that are approved and whose subscription hasn't lapsed are shown to patients.
export const VISIBLE = `p.approval_status = 'approved' AND p.subscription_status != 'expired'`;

function coords(req) {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng) ? { lat, lng } : null;
}

/** Decode an optional patient token without failing the request. */
function optionalPatient(req) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) return null;
  try {
    const p = jwt.verify(h.slice(7), config.jwtSecret);
    return p.role === 'patient' ? Number(p.sub) : null;
  } catch { return null; }
}

export function stockLabel(qty, threshold = 10) {
  if (qty <= 0) return 'Out of stock';
  if (qty <= threshold) return 'Low stock';
  return 'Available';
}

export function publicPharmacy(p, here) {
  return {
    id: p.id,
    name: p.name,
    address: p.address,
    area: p.area,
    city: p.city,
    region: p.region,
    phone: p.phone,
    whatsapp: p.whatsapp,
    lat: p.lat,
    lng: p.lng,
    bio: p.bio,
    openingHours: p.opening_hours,
    offersDelivery: !!p.offers_delivery,
    deliveryFee: p.delivery_fee,
    deliveryRadiusKm: p.delivery_radius_km ?? null,
    logoImageId: p.logo_image_id ?? null,
    coverImageId: p.cover_image_id ?? null,
    brandColor: p.brand_color ?? null,
    distanceKm: here ? distanceKm(here.lat, here.lng, p.lat, p.lng) : null,
  };
}

const sortByDistance = (a, b) => (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9);

/** Serve a stored picture. Ids change when a picture is replaced, so it can be cached forever. */
r.get('/images/:id', async (req, res) => {
  const img = (await db.get('SELECT mime, data FROM images WHERE id = ?', Number(req.params.id)));
  if (!img) throw notFound('Image not found');
  res.setHeader('Content-Type', img.mime);
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.end(Buffer.from(img.data));
});

// A medicine's picture: its catalogue photo, else any pharmacy's photo of it.
const MED_IMAGE = `COALESCE(m.image_id, (SELECT ii.image_id FROM inventory ii WHERE ii.medicine_id = m.id AND ii.image_id IS NOT NULL LIMIT 1))`;

r.get('/config', async (req, res) => {
  const app = ['patient', 'pharmacy', 'admin'].includes(req.query.app) ? req.query.app : 'patient';
  const flags = (await db.all(`SELECT key, enabled FROM feature_flags WHERE audience IN ('all', ?)`, app));
  const announcements = (await db.all(
    `SELECT id, title, body, created_at AS "createdAt" FROM announcements WHERE active = 1 AND audience IN ('all', ?) ORDER BY id DESC LIMIT 5`
  , app));
  res.json({
    // The health assistant also needs an AI key on the server (Claude or Gemini), so the app hides it until both are set.
    features: Object.fromEntries(flags.map((f) => [f.key, !!f.enabled && (f.key !== 'health_assistant' || !!process.env.ANTHROPIC_API_KEY || !!process.env.GEMINI_API_KEY)])),
    announcements,
    // Shown in the app: while the free AI tier is used, prompts may be used by the provider to improve its models.
    aiTestMode: !config.aiNoTraining && !!(process.env.ANTHROPIC_API_KEY || process.env.GEMINI_API_KEY),
    policyVersion: POLICY_VERSION,
    // Newest Android build and its download, so older installs can offer the update.
    android: app === 'patient' ? await latestAndroidRelease() : null,
    mapsWebKey: config.googleMaps.webKey || null,
    privacyUrl: `${config.siteUrl}/privacy.html`,
    termsUrl: `${config.siteUrl}/terms.html`,
    settings: {
      supportPhone: await getSetting('support_phone'),
      minAppVersion: await getSetting('min_app_version'),
      subscriptionPriceGhs: Number(await getSetting('subscription_price_ghs')),
    },
  });
});

/** Home feed: nearby pharmacies, popular medicines and prices near you. */
r.get('/home', async (req, res) => {
  const here = coords(req);
  const insured = await viewerInsured(req);
  const pharmacies = (await db.all(`SELECT p.* FROM pharmacies p WHERE ${VISIBLE}`))
    .map((p) => publicPharmacy(p, here)).sort(sortByDistance);
  const nearby = pharmacies.slice(0, 8);
  const nearbyIds = new Set(nearby.map((p) => p.id));

  const popular = (await db.all(`
    SELECT m.id, m.name, m.strength, m.form, m.category, ${MED_IMAGE} AS "imageId",
           COUNT(CASE WHEN i.quantity > 0 THEN 1 END) AS pharmacies,
           MIN(CASE WHEN i.quantity > 0 THEN i.price END) AS "minPrice",
           (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi WHERE oi.medicine_id = m.id) AS sold
    FROM medicines m
    JOIN inventory i ON i.medicine_id = m.id
    JOIN pharmacies p ON p.id = i.pharmacy_id AND ${VISIBLE}
    GROUP BY m.id ORDER BY sold DESC, pharmacies DESC, m.name LIMIT 10
  `));

  // Medicine + price cards from nearby pharmacies first, then others.
  const offers = (await db.all(`
    SELECT i.id AS "inventoryId", i.price, i.quantity, i.low_stock_threshold AS threshold, i.discount_kind, i.discount_value, i.discount_for, i.discount_ends_on,
           p.*, m.id AS "medicineId", m.name AS med_name, m.strength AS med_strength, m.form AS med_form, COALESCE(i.image_id, m.image_id) AS item_image_id
    FROM inventory i JOIN medicines m ON m.id = i.medicine_id
    JOIN pharmacies p ON p.id = i.pharmacy_id AND ${VISIBLE}
    WHERE i.quantity > 0 ORDER BY i.updated_at DESC LIMIT 200
  `)).map((o) => ({
    inventoryId: o.inventoryId,
    medicine: { id: o.medicineId, name: o.med_name, strength: o.med_strength, form: o.med_form },
    imageId: o.item_image_id ?? null,
    ...priced(o, insured),
    stock: stockLabel(o.quantity, o.threshold),
    pharmacy: publicPharmacy(o, here),
  }));
  offers.sort((a, b) => (nearbyIds.has(b.pharmacy.id) - nearbyIds.has(a.pharmacy.id)) || sortByDistance(a.pharmacy, b.pharmacy));

  const seen = new Set();
  const nearbyOffers = [];
  for (const o of offers) {
    if (seen.has(o.medicine.id)) continue; // one card per medicine, closest pharmacy first
    seen.add(o.medicine.id);
    nearbyOffers.push(o);
    if (nearbyOffers.length >= 12) break;
  }

  const mins = await minPrices(popular.map((m) => m.id), insured);
  for (const m of popular) m.minPrice = mins.get(m.id) ?? null;
  res.json({
    nearbyPharmacies: nearby,
    otherPharmacies: pharmacies.slice(8, 20),
    popularMedicines: popular,
    offers: nearbyOffers,
  });
});

/** Search medicines by name. Returns availability summary per medicine. */
r.get('/medicines/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ results: [] });
  const like = `%${q.replace(/[%_]/g, '')}%`;
  const results = (await db.all(`
    SELECT m.id, m.name, m.strength, m.form, m.category, m.requires_prescription AS "requiresPrescription", ${MED_IMAGE} AS "imageId",
           COUNT(DISTINCT CASE WHEN i.quantity > 0 AND ${VISIBLE} THEN p.id END) AS pharmacies,
           MIN(CASE WHEN i.quantity > 0 AND ${VISIBLE} THEN i.price END) AS "minPrice"
    FROM medicines m
    LEFT JOIN inventory i ON i.medicine_id = m.id
    LEFT JOIN pharmacies p ON p.id = i.pharmacy_id
    WHERE m.name ILIKE ? OR m.category ILIKE ? OR (m.name || ' ' || m.strength) ILIKE ?
    GROUP BY m.id
    ORDER BY (m.name ILIKE ?) DESC, pharmacies DESC, m.name
    LIMIT 40
  `, like, like, like, `${q.replace(/[%_]/g, '')}%`));

  const patientId = optionalPatient(req);
  const mins = await minPrices(results.map((m) => m.id), await insurance.isInsured(patientId));
  for (const m of results) m.minPrice = mins.get(m.id) ?? null;
  if (patientId) {
    (await db.run('DELETE FROM recent_searches WHERE patient_id = ? AND lower(query) = lower(?)', patientId, q));
    (await db.run('INSERT INTO recent_searches (patient_id, query) VALUES (?, ?)', patientId, q));
  }
  res.json({ results: results.map((m) => ({ ...m, requiresPrescription: !!m.requiresPrescription })) });
});

/** Which pharmacies stock a medicine, with price, stock level and distance. */
r.get('/medicines/:id/pharmacies', async (req, res) => {
  const here = coords(req);
  const insured = await viewerInsured(req);
  const med = (await db.get(`SELECT m.*, ${MED_IMAGE} AS any_image_id FROM medicines m WHERE m.id = ?`, req.params.id));
  if (med) {
    const c = await db.get('SELECT author, license FROM images WHERE id = ? AND auto = 1', med.any_image_id);
    med.credit = c ? creditText(c.author, c.license) : null;
  }
  if (!med) throw notFound('Medicine not found');
  const rows = (await db.all(`
    SELECT p.*, i.id AS "inventoryId", i.price, i.discount_kind, i.discount_value, i.discount_for, i.discount_ends_on, i.quantity, i.low_stock_threshold AS threshold, i.updated_at AS "stockUpdatedAt", i.image_id AS item_image_id,
           ci.author AS credit_author, ci.license AS credit_license
    FROM inventory i JOIN pharmacies p ON p.id = i.pharmacy_id
    LEFT JOIN images ci ON ci.id = COALESCE(i.image_id, ?) AND ci.auto = 1
    WHERE i.medicine_id = ? AND ${VISIBLE}
  `, med.image_id, med.id));
  let list = rows.map((x) => ({
    inventoryId: x.inventoryId,
    imageId: x.item_image_id ?? med.image_id ?? null,
    imageCredit: creditText(x.credit_author, x.credit_license),
    ...priced(x, insured),
    quantity: x.quantity,
    stock: stockLabel(x.quantity, x.threshold),
    stockUpdatedAt: x.stockUpdatedAt,
    pharmacy: publicPharmacy(x, here),
  }));
  const sort = req.query.sort === 'price' ? 'price' : 'distance';
  list.sort((a, b) => (b.quantity > 0) - (a.quantity > 0) ||
    (sort === 'price' ? a.price - b.price : sortByDistance(a.pharmacy, b.pharmacy)));
  const inStock = list.filter((l) => l.quantity > 0);
  res.json({
    medicine: { id: med.id, name: med.name, strength: med.strength, form: med.form, category: med.category, description: med.description, requiresPrescription: !!med.requires_prescription, imageId: med.any_image_id ?? null, imageCredit: med.credit },
    available: inStock.length > 0,
    cheapest: inStock.length ? Math.min(...inStock.map((l) => l.price)) : null,
    pharmacies: list.map(({ quantity, ...rest }) => rest),
  });
});

/** Pharmacy directory / search by name or area. */
r.get('/pharmacies', async (req, res) => {
  const here = coords(req);
  const q = String(req.query.q || '').trim();
  const like = `%${q.replace(/[%_]/g, '')}%`;
  const rows = q
    ? (await db.all(`SELECT p.* FROM pharmacies p WHERE ${VISIBLE} AND (p.name ILIKE ? OR p.area ILIKE ? OR p.city ILIKE ? OR p.address ILIKE ?)`, like, like, like, like))
    : (await db.all(`SELECT p.* FROM pharmacies p WHERE ${VISIBLE}`));
  let list = rows.map((p) => publicPharmacy(p, here));
  if (req.query.delivery === 'true') list = list.filter((p) => p.offersDelivery);
  list.sort(sortByDistance);
  res.json({ pharmacies: list });
});

/** Full pharmacy profile with its stock and prices. */
r.get('/pharmacies/:id', async (req, res) => {
  const insured = await viewerInsured(req);
  const here = coords(req);
  const p = (await db.get(`SELECT p.* FROM pharmacies p WHERE p.id = ? AND ${VISIBLE}`, req.params.id));
  if (!p) throw notFound('Pharmacy not found');
  const q = String(req.query.q || '').trim();
  const like = `%${q.replace(/[%_]/g, '')}%`;
  const stock = (await db.all(`
    SELECT i.id AS "inventoryId", i.price, i.discount_kind, i.discount_value, i.discount_for, i.discount_ends_on, i.quantity, i.low_stock_threshold AS threshold, i.updated_at AS "updatedAt",
           m.id AS "medicineId", m.name, m.strength, m.form, m.category, m.requires_prescription AS rx,
           COALESCE(i.image_id, m.image_id) AS "imageId", ci.author AS credit_author, ci.license AS credit_license
    FROM inventory i JOIN medicines m ON m.id = i.medicine_id
    LEFT JOIN images ci ON ci.id = COALESCE(i.image_id, m.image_id) AND ci.auto = 1
    WHERE i.pharmacy_id = ? AND (? = '' OR m.name ILIKE ?)
    ORDER BY (i.quantity > 0) DESC, m.name
  `, p.id, q, like)).map((s) => ({
    inventoryId: s.inventoryId,
    medicine: { id: s.medicineId, name: s.name, strength: s.strength, form: s.form, category: s.category, requiresPrescription: !!s.rx },
    imageId: s.imageId ?? null,
    imageCredit: creditText(s.credit_author, s.credit_license),
    ...priced(s, insured),
    stock: stockLabel(s.quantity, s.threshold),
    updatedAt: s.updatedAt,
  }));
  const ratingRow = (await db.get(`SELECT COUNT(*) AS n FROM orders WHERE pharmacy_id = ? AND status = 'completed'`, p.id));
  res.json({ pharmacy: { ...publicPharmacy(p, here), completedOrders: ratingRow.n, lastStockUpdate: p.last_sync_at }, stock });
});

export default r;
