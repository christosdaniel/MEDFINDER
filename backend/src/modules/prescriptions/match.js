// Compare pharmacies for a list of medicines: who has everything, what it costs, how far.
import { priceFor } from '../pricing/index.js';
import { bad, distanceKm } from '../../lib/http.js';
import { VISIBLE } from '../../routes/public.js';

const MAX_RESULTS = 20;

export function createMatcher({ db }) {
  return async function matchPharmacies({ items, lat, lng, insured = false } = {}) {
    if (!Array.isArray(items) || !items.length) throw bad('Add at least one medicine');
    if (items.length > 30) throw bad('Too many medicines in one list');
    const wanted = new Map();
    for (const it of items) {
      const id = Number(it?.medicineId); const qty = Math.round(Number(it?.quantity));
      if (!Number.isInteger(id) || id < 1) throw bad('Pick each medicine from the list');
      if (!Number.isFinite(qty) || qty < 1 || qty > 100) throw bad('Each quantity must be between 1 and 100');
      wanted.set(id, (wanted.get(id) || 0) + qty);
    }
    const ids = [...wanted.keys()];
    const meds = new Map((await db.all('SELECT id, name, strength, requires_prescription FROM medicines WHERE id = ANY(?::int[])', ids)).map((m) => [m.id, m]));
    if (!meds.size) return [];
    const rows = await db.all(`
      SELECT i.pharmacy_id, i.medicine_id, i.price, i.quantity, i.discount_kind, i.discount_value, i.discount_for, i.discount_ends_on,
             p.name, p.area, p.city, p.lat, p.lng, p.logo_image_id, p.offers_delivery, p.delivery_fee
      FROM inventory i JOIN pharmacies p ON p.id = i.pharmacy_id
      WHERE i.medicine_id = ANY(?::int[]) AND i.quantity > 0 AND ${VISIBLE}`, [...meds.keys()]);
    const byPharmacy = new Map();
    for (const r of rows) {
      if (!byPharmacy.has(r.pharmacy_id)) byPharmacy.set(r.pharmacy_id, { info: r, stock: new Map() });
      byPharmacy.get(r.pharmacy_id).stock.set(r.medicine_id, r);
    }
    const here = lat != null && lng != null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) ? { lat: Number(lat), lng: Number(lng) } : null;
    const results = [...byPharmacy.values()].map(({ info, stock }) => {
      const lines = ids.filter((id) => meds.has(id)).map((id) => {
        const m = meds.get(id); const s = stock.get(id); const quantity = wanted.get(id);
        const short = !!s && s.quantity < quantity;
        return { medicineId: id, name: m.name, strength: m.strength, requiresPrescription: !!m.requires_prescription,
          ...(s ? (({ price, was, tag, insuredPrice }) => ({ price, was, tag, insuredPrice }))(priceFor(s, { insured })) : { price: null, was: null, tag: null, insuredPrice: null }),
          quantity, available: !!s && !short, short };
      });
      const missing = lines.filter((l) => !l.available).length;
      const d = here ? distanceKm(here.lat, here.lng, info.lat, info.lng) : null;
      return {
        pharmacy: { id: info.pharmacy_id, name: info.name, area: info.area, city: info.city, logoImageId: info.logo_image_id ?? null, offersDelivery: !!info.offers_delivery, deliveryFee: info.delivery_fee },
        distanceKm: d == null ? null : Math.round(d * 10) / 10,
        hasAll: missing === 0, missing,
        total: Math.round(lines.filter((l) => l.available).reduce((t, l) => t + l.price * l.quantity, 0) * 100) / 100,
        lines,
      };
    });
    results.sort((a, b) => a.missing - b.missing || (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9) || a.total - b.total);
    return results.slice(0, MAX_RESULTS);
  };
}
