// The one price rule. Every price the API shows and every order line uses priceFor,
// so the patient pays exactly what they were shown and the app can't fake a discount.
// Ghana is GMT+0 all year, so "today" is the UTC date.

export const todayUtc = () => new Date().toISOString().slice(0, 10);

/** A DATE column as YYYY-MM-DD (drivers return either a string or a local-midnight Date). */
export function ymd(d) {
  if (d == null) return null;
  if (d instanceof Date) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return String(d).slice(0, 10);
}

const cents = (n) => Math.round(n * 100) / 100;

/**
 * @param item  stock row: price, discount_kind ('percent'|'price'|null), discount_value,
 *              discount_for ('everyone'|'insured'), discount_ends_on (date|null)
 * @param opts  insured: whether this patient has a verified, unexpired card
 */
export function priceFor(item, { insured = false, today = todayUtc() } = {}) {
  const normal = Number(item.price);
  const none = { price: normal, was: null, tag: null, insuredPrice: null, discount: null };
  if (!item.discount_kind) return none;
  const endsOn = ymd(item.discount_ends_on);
  const value = Number(item.discount_value);
  const discounted = item.discount_kind === 'percent' ? cents(normal * (1 - value / 100)) : cents(value);
  const active = discounted > 0 && discounted < normal && (!endsOn || today <= endsOn);
  const discount = { kind: item.discount_kind, value, for: item.discount_for, endsOn, active };
  if (!active) return { ...none, discount };
  if (item.discount_for === 'insured' && !insured) return { ...none, insuredPrice: discounted, discount };
  return { price: discounted, was: normal, tag: item.discount_for === 'insured' ? 'insured' : 'sale', insuredPrice: null, discount };
}
