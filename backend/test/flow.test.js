// End-to-end flow test matching the activity diagram:
// pharmacy signs up → admin approves → pharmacy publishes stock (Excel / CSV)
// → patient signs up + OTP → searches → orders → pharmacy updates status → patient tracks.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'medfinder-test-'));
process.env.PGLITE_DIR = 'memory://'; // throwaway embedded Postgres
delete process.env.DATABASE_URL;
process.env.ADMIN_EMAIL = 'admin@test.gh';
process.env.ADMIN_PASSWORD = 'Admin@12345';
// No real Wikimedia calls in tests; the photo-lookup test uses a fake.
process.env.PHOTO_LOOKUP = 'off';
process.env.PHOTO_LOOKUP_GAP_MS = '0';

const { createApp } = await import('../src/app.js');
const { ensureAdmin } = await import('../src/seed.js');
const { dbReady, closeDb } = await import('../src/db.js');

let server, base;
before(async () => {
  await dbReady;
  await ensureAdmin();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => { server.close(); await closeDb(); fs.rmSync(dir, { recursive: true, force: true }); });

async function call(method, url, { token, body, form, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(base + url, { method, headers: h, body: payload });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, ...json };
}

const S = {};

test('pharmacy registers and is pending', async () => {
  const r = await call('POST', '/pharmacy/auth/register', { body: {
    name: 'Test Pharmacy', ownerName: 'Kojo', email: 'TEST@ph.gh', phone: '0201112222', password: 'secret123',
    licenseNumber: 'PC/1', address: '1 Ring Road', area: 'Osu', lat: 5.556, lng: -0.18, offersDelivery: true, deliveryFee: 10, acceptTerms: true,
  } });
  assert.equal(r.status, 201, r.error);
  assert.equal(r.needsVerification, true);
  const v = await call('POST', '/pharmacy/auth/verify-email', { body: { email: r.email, code: r.devOtp } });
  assert.equal(v.status, 200, v.error);
  Object.assign(r, v);
  assert.equal(r.pharmacy.approvalStatus, 'pending');
  assert.equal(r.pharmacy.phone, '+233201112222');
  S.ph = r.token;
  S.phId = r.pharmacy.id;
});

test('pharmacy imports stock from Excel and CSV', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Stock');
  ws.addRow(['Drug Name', 'Selling Price', 'Qty on hand', 'Reorder level']);
  ws.addRow(['Paracetamol 500mg', 9.5, 100, 20]);
  ws.addRow(['Coartem 20/120mg', 38, 3, 5]);
  ws.addRow(['', '', '', '']);
  ws.addRow(['Bad Row', 'abc', 1, 1]);
  const buf = await wb.xlsx.writeBuffer();

  const preview = new FormData();
  preview.append('file', new Blob([buf]), 'stock.xlsx');
  preview.append('dryRun', 'true');
  const p = await call('POST', '/pharmacy/inventory/import', { token: S.ph, form: preview });
  assert.equal(p.status, 200, p.error);
  assert.equal(p.mapping.name, 'Drug Name');
  assert.equal(p.mapping.price, 'Selling Price');
  assert.equal(p.mapping.quantity, 'Qty on hand');
  assert.equal(p.validRows, 2);
  assert.equal(p.items[0].strength, '500mg');
  assert.equal(p.errors.length, 1);

  const fd = new FormData();
  fd.append('file', new Blob([buf]), 'stock.xlsx');
  const r = await call('POST', '/pharmacy/inventory/import', { token: S.ph, form: fd });
  assert.equal(r.status, 200, r.error);
  assert.equal(r.created, 2);

  const csv = new FormData();
  csv.append('file', new Blob(['Medicine,Strength,Price,Quantity\nParacetamol,500mg,10,80\nAmoxicillin,500mg,24,40\n']), 'stock.csv');
  const c = await call('POST', '/pharmacy/inventory/import', { token: S.ph, form: csv });
  assert.equal(c.status, 200, c.error);
  assert.equal(c.updated, 1);
  assert.equal(c.created, 1);

  const inv = await call('GET', '/pharmacy/inventory', { token: S.ph });
  assert.equal(inv.items.length, 3);
  assert.equal(inv.items.find((i) => i.name === 'Paracetamol').price, 10);
});

test('pending pharmacy is hidden from patients', async () => {
  const r = await call('GET', '/medicines/search?q=para');
  assert.equal(r.results[0].pharmacies, 0);
});

test('admin approves the pharmacy', async () => {
  const login = await call('POST', '/admin/auth/login', { body: { email: 'admin@test.gh', password: 'Admin@12345' } });
  assert.equal(login.status, 200, login.error);
  S.admin = login.token;
  const list = await call('GET', '/admin/pharmacies?status=pending', { token: S.admin });
  assert.equal(list.pharmacies.length, 1);
  const noReason = await call('POST', `/admin/pharmacies/${S.phId}/decision`, { token: S.admin, body: { action: 'reject' } });
  assert.equal(noReason.status, 400);
  const ok = await call('POST', `/admin/pharmacies/${S.phId}/decision`, { token: S.admin, body: { action: 'approve' } });
  assert.equal(ok.pharmacy.approvalStatus, 'approved');
  const notes = await call('GET', '/pharmacy/notifications', { token: S.ph });
  assert.ok(notes.notifications.some((n) => n.type === 'approval'));
});

test('patient signs up with OTP and is remembered', async () => {
  const reg = await call('POST', '/patient/auth/register', { body: { firstName: 'Ama', lastName: 'Mensah', phone: '024 123 4567', email: 'ama@test.gh', password: 'pass1234', acceptTerms: true } });
  assert.equal(reg.status, 201, reg.error);
  assert.equal(reg.email, 'ama@test.gh');
  assert.match(reg.devOtp, /^\d{6}$/);
  const wrong = await call('POST', '/patient/auth/verify-email', { body: { email: reg.email, code: '000000' === reg.devOtp ? '111111' : '000000' } });
  assert.equal(wrong.status, 400);
  const v = await call('POST', '/patient/auth/verify-email', { body: { email: reg.email, code: reg.devOtp } });
  assert.equal(v.status, 200, v.error);
  S.pt = v.token;
  const me = await call('GET', '/patient/me', { token: S.pt });
  assert.equal(me.patient.firstName, 'Ama');
  const login = await call('POST', '/patient/auth/login', { body: { login: '0241234567', password: 'pass1234' } });
  assert.ok(login.token);
  const dup = await call('POST', '/patient/auth/register', { body: { firstName: 'A', lastName: 'B', phone: '0241234567', email: 'other@test.gh', password: 'pass1234', acceptTerms: true } });
  assert.equal(dup.status, 409);
});

test('patient searches, compares and orders; pharmacy fulfils', async () => {
  const s = await call('GET', '/medicines/search?q=para&lat=5.55&lng=-0.18', { token: S.pt });
  const para = s.results[0];
  assert.equal(para.pharmacies, 1);
  const list = await call('GET', `/medicines/${para.id}/pharmacies?lat=5.55&lng=-0.18`);
  assert.equal(list.pharmacies[0].pharmacy.name, 'Test Pharmacy');
  assert.ok(list.pharmacies[0].pharmacy.distanceKm < 2);
  const recent = await call('GET', '/patient/recent-searches', { token: S.pt });
  assert.deepEqual(recent.searches, ['para']);

  const tooMany = await call('POST', '/patient/orders', { token: S.pt, body: { pharmacyId: S.phId, method: 'pickup', items: [{ medicineId: para.id, quantity: 99 }] } });
  assert.equal(tooMany.status, 400);
  const noAddr = await call('POST', '/patient/orders', { token: S.pt, body: { pharmacyId: S.phId, method: 'delivery', items: [{ medicineId: para.id, quantity: 2 }] } });
  assert.equal(noAddr.status, 400);

  const o = await call('POST', '/patient/orders', { token: S.pt, body: { pharmacyId: S.phId, method: 'delivery', deliveryAddress: 'Osu Badu St', items: [{ medicineId: para.id, quantity: 2 }] } });
  assert.equal(o.status, 201, o.error);
  assert.equal(o.order.total, 30);
  S.order = o.order.id;

  const pend = await call('GET', '/pharmacy/orders?status=pending', { token: S.ph });
  assert.equal(pend.orders.length, 1);
  assert.equal(pend.orders[0].patient.phone, '+233241234567');

  const skip = await call('POST', `/pharmacy/orders/${S.order}/status`, { token: S.ph, body: { status: 'completed' } });
  assert.equal(skip.status, 400);
  for (const st of ['accepted', 'preparing', 'out_for_delivery', 'completed']) {
    const r = await call('POST', `/pharmacy/orders/${S.order}/status`, { token: S.ph, body: { status: st } });
    assert.equal(r.status, 200, r.error);
  }
  const inv = await call('GET', '/pharmacy/inventory?q=Paracetamol', { token: S.ph });
  assert.equal(inv.items[0].quantity, 78);

  const tracked = await call('GET', `/patient/orders/${S.order}`, { token: S.pt });
  assert.equal(tracked.order.status, 'completed');
  assert.equal(tracked.order.timeline.length, 5);
  const notes = await call('GET', '/patient/notifications', { token: S.pt });
  assert.ok(notes.notifications.some((n) => n.title.includes('on the way')));
});

test('restock alert fires when stock returns', async () => {
  const s = await call('GET', '/medicines/search?q=amox');
  const amox = s.results[0];
  const inv = await call('GET', '/pharmacy/inventory?q=Amox', { token: S.ph });
  await call('PATCH', `/pharmacy/inventory/${inv.items[0].id}`, { token: S.ph, body: { quantity: 0 } });
  const a = await call('POST', '/patient/restock-alerts', { token: S.pt, body: { medicineId: amox.id } });
  assert.equal(a.status, 201);
  await call('PATCH', `/pharmacy/inventory/${inv.items[0].id}`, { token: S.ph, body: { quantity: 15 } });
  const notes = await call('GET', '/patient/notifications', { token: S.pt });
  assert.ok(notes.notifications.some((n) => n.type === 'restock'));
});

test('sync agent endpoint accepts a stock file with the sync key', async () => {
  const key = (await call('GET', '/pharmacy/sync-key', { token: S.ph })).syncKey;
  const bad = await call('GET', '/sync/ping', { headers: { 'X-Sync-Key': 'nope' } });
  assert.equal(bad.status, 401);
  const fd = new FormData();
  fd.append('file', new Blob(['Product,Price,Stock\nVitamin C 1000mg,35,50\n']), 'export.csv');
  const r = await call('POST', '/sync/stock', { form: fd, headers: { 'X-Sync-Key': key } });
  assert.equal(r.status, 200, r.error);
  assert.equal(r.created, 1);
});

test('admin feature flags reach the apps', async () => {
  await call('PATCH', '/admin/features/delivery', { token: S.admin, body: { enabled: false } });
  const cfg = await call('GET', '/config?app=patient');
  assert.equal(cfg.features.delivery, false);
  const s = await call('GET', '/medicines/search?q=para');
  const o = await call('POST', '/patient/orders', { token: S.pt, body: { pharmacyId: S.phId, method: 'delivery', deliveryAddress: 'x', items: [{ medicineId: s.results[0].id, quantity: 1 }] } });
  assert.equal(o.status, 400);
  await call('PATCH', '/admin/features/delivery', { token: S.admin, body: { enabled: true } });
});

test('complaints flow to admin', async () => {
  const c = await call('POST', '/patient/complaints', { token: S.pt, body: { pharmacyId: S.phId, subject: 'Wrong stock', details: 'Listed as available but was out.' } });
  assert.equal(c.status, 201, c.error);
  const list = await call('GET', '/admin/complaints', { token: S.admin });
  assert.equal(list.complaints[0].subject, 'Wrong stock');
  const u = await call('PATCH', `/admin/complaints/${c.id}`, { token: S.admin, body: { status: 'resolved', adminNote: 'Pharmacy warned' } });
  assert.equal(u.status, 200);
});

test('role separation is enforced', async () => {
  const r = await call('GET', '/admin/stats', { token: S.pt });
  assert.equal(r.status, 403);
  const r2 = await call('GET', '/pharmacy/orders', { token: S.pt });
  assert.equal(r2.status, 403);
});

test('home feed offers carry the medicine name, not the pharmacy name', async () => {
  const h = await call('GET', '/home?lat=5.55&lng=-0.18');
  assert.ok(h.offers.length > 0);
  for (const o of h.offers) assert.notEqual(o.medicine.name, o.pharmacy.name);
  assert.ok(h.offers.some((o) => o.medicine.name === 'Paracetamol'));
});

test('column detection handles common pharmacy spreadsheet headers', async () => {
  const { detectMapping } = await import('../src/lib/stockImport.js');
  assert.deepEqual(detectMapping(['Item Name', 'Unit Price', 'QOH']), { name: 'Item Name', price: 'Unit Price', quantity: 'QOH' });
  const m = detectMapping(['Product Code', 'Drug', 'Dosage Form', 'Selling Price (GHS)', 'Stock Level', 'Reorder Level']);
  assert.equal(m.name, 'Drug');
  assert.equal(m.price, 'Selling Price (GHS)');
  assert.equal(m.quantity, 'Stock Level');
  assert.equal(m.form, 'Dosage Form');
  assert.equal(m.low_stock_threshold, 'Reorder Level');
});

test('medicine names are split into name, strength and form', async () => {
  const { splitStrength } = await import('../src/lib/stockImport.js');
  assert.deepEqual(splitStrength('Paracetamol 500mg Tablets'), { name: 'Paracetamol', strength: '500mg', form: 'Tablets' });
  assert.deepEqual(splitStrength('Amoxicillin Caps 500mg'), { name: 'Amoxicillin', strength: '500mg', form: 'Capsules' });
  assert.deepEqual(splitStrength('Coartem 20/120mg'), { name: 'Coartem', strength: '20/120mg', form: null });
  assert.deepEqual(splitStrength('Cough syrup (Benylin) 100ml'), { name: 'Cough syrup (Benylin)', strength: '100ml', form: null });
  assert.deepEqual(splitStrength('Panadol Extra'), { name: 'Panadol Extra', strength: '', form: null });
});

test('real-world spreadsheet: title rows, pack size column, totals row; unreadable files get a clear message', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Stock List');
  ws.addRow(['TEST PHARMACY - STOCK LIST']);
  ws.addRow([]);
  ws.addRow(['S/N', 'Item Description', 'Pack Size', 'Selling Price', 'Qty In Stock']);
  ws.addRow([1, 'Paracetamol 500mg Tablets', '100s', 9.5, 120]);
  ws.addRow([2, 'Amoxicillin Caps 500mg', '21s', 24, 40]);
  ws.addRow(['', 'TOTAL', '', '', { formula: 'SUM(E4:E5)', result: 160 }]);
  const fd = new FormData();
  fd.append('file', new Blob([await wb.xlsx.writeBuffer()]), 'stock-list.xlsx');
  fd.append('dryRun', 'true');
  const r = await call('POST', '/pharmacy/inventory/import', { token: S.ph, form: fd });
  assert.equal(r.status, 200, r.error);
  assert.equal(r.validRows, 2);
  assert.deepEqual(r.errors, []);
  assert.equal(r.mapping.strength, undefined);
  assert.deepEqual([r.items[0].name, r.items[0].strength, r.items[0].form], ['Paracetamol', '500mg', 'Tablets']);

  const broken = new FormData();
  broken.append('file', new Blob(['this is not really an excel file']), 'renamed.xlsx');
  const b = await call('POST', '/pharmacy/inventory/import', { token: S.ph, form: broken });
  assert.equal(b.status, 400);
  assert.match(b.error, /couldn't read "renamed\.xlsx"/);
});

test('pictures: pharmacy logo, medicine photos (with catalogue fallback) and patient profile photo', async () => {
  const sharp = (await import('sharp')).default;
  const png = await sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#23a455' } }).png().toBuffer();
  const form = (name = 'photo.png', buf = png, type = 'image/png') => { const fd = new FormData(); fd.append('image', new Blob([buf], { type }), name); return fd; };

  // pharmacy logo, resized to a 512px square
  const logo = await call('POST', '/pharmacy/me/logo', { token: S.ph, form: form() });
  assert.equal(logo.status, 200, logo.error);
  const logoId = logo.pharmacy.logoImageId;
  assert.ok(logoId);
  const imgRes = await fetch(`${base}/images/${logoId}`);
  assert.equal(imgRes.headers.get('content-type'), 'image/jpeg');
  const meta = await sharp(Buffer.from(await imgRes.arrayBuffer())).metadata();
  assert.deepEqual([meta.width, meta.height], [512, 512]);
  const pub = await call('GET', `/pharmacies/${S.phId}`);
  assert.equal(pub.pharmacy.logoImageId, logoId);

  // medicine photo on a stock item becomes the catalogue default too
  const inv = await call('GET', '/pharmacy/inventory?q=Paracetamol', { token: S.ph });
  const item = inv.items[0];
  const up = await call('POST', `/pharmacy/inventory/${item.id}/image`, { token: S.ph, form: form('pack.png') });
  assert.equal(up.status, 200, up.error);
  assert.ok(up.item.imageId);
  assert.ok(up.item.catalogueImageId);
  assert.notEqual(up.item.imageId, up.item.catalogueImageId);
  const search = await call('GET', '/medicines/search?q=Paracetamol');
  assert.ok(search.results[0].imageId);
  const compare = await call('GET', `/medicines/${item.medicineId}/pharmacies`);
  assert.equal(compare.pharmacies[0].imageId, up.item.imageId);
  assert.equal(compare.pharmacies[0].pharmacy.logoImageId, logoId);

  // replacing a photo removes the old one
  const up2 = await call('POST', `/pharmacy/inventory/${item.id}/image`, { token: S.ph, form: form('pack2.png') });
  assert.notEqual(up2.item.imageId, up.item.imageId);
  assert.equal((await fetch(`${base}/images/${up.item.imageId}`)).status, 404);

  // patient profile photo, visible to the pharmacy on orders
  const av = await call('POST', '/patient/me/avatar', { token: S.pt, form: form('me.png') });
  assert.equal(av.status, 200, av.error);
  assert.ok(av.patient.avatarImageId);
  const orders = await call('GET', '/pharmacy/orders?status=history', { token: S.ph });
  assert.equal(orders.orders[0].patient.avatarImageId, av.patient.avatarImageId);

  // non-images are rejected with a clear message
  const badUp = await call('POST', '/patient/me/avatar', { token: S.pt, form: form('notes.txt', Buffer.from('hello'), 'text/plain') });
  assert.equal(badUp.status, 400);
  const fakeJpg = await call('POST', '/patient/me/avatar', { token: S.pt, form: form('fake.jpg', Buffer.from('not an image'), 'image/jpeg') });
  assert.equal(fakeJpg.status, 400);
  assert.match(fakeJpg.error, /couldn't read that photo/);

  // removing
  const del = await call('DELETE', '/patient/me/avatar', { token: S.pt });
  assert.equal(del.patient.avatarImageId, null);
});

test('automatic medicine photos from Wikimedia Commons (fake network)', async () => {
  const sharp = (await import('sharp')).default;
  const lookup = await import('../src/lib/photoLookup.js');
  const jpg = await sharp({ create: { width: 900, height: 700, channels: 3, background: '#c0392b' } }).jpeg().toBuffer();
  const info = (title, license, extra = {}) => ({
    title: `File:${title}`, index: extra.index ?? 1,
    imageinfo: [{ mime: extra.mime || 'image/jpeg', width: 1200, height: 900,
      thumburl: `https://thumb.wikimedia.org/wikipedia/commons/thumb/x/${encodeURIComponent(title)}/800px-x.jpg`,
      descriptionurl: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(title)}`,
      extmetadata: { LicenseShortName: { value: license }, Artist: { value: '<a href="#">Jane Photographer</a>' }, ImageDescription: { value: extra.description || '' } } }],
  });
  const calls = [];
  lookup.setFetch(async (url) => {
    calls.push(String(url));
    if (String(url).startsWith('https://commons.wikimedia.org/w/api.php')) {
      return new Response(JSON.stringify({ query: { pages: {
        1: info('Cetirizine molecule 3D.png', 'CC BY-SA 4.0', { index: 1, mime: 'image/png' }),
        2: info('Hydroxyzine-cetirizine pack.jpg', 'CC BY 4.0', { index: 2 }),
        3: info('Cetirizine 10mg tablets.jpg', 'CC BY-SA 4.0', { index: 3 }),
        4: info('Cetirizine box.jpg', 'All rights reserved', { index: 4 }),
        5: info('Bottle of Doxycycline.jpg', 'CC BY 2.0', { index: 5, description: 'pills' }),
        6: info('Cetirizine advertising billboard at bus stop.jpg', 'CC0', { index: 6, description: 'Cetirizine 10mg tablets advert' }),
      } } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (String(url).startsWith('https://thumb.wikimedia.org/')) return new Response(jpg, { status: 200 });
    return new Response('nope', { status: 404 });
  });
  delete process.env.PHOTO_LOOKUP;
  try {
    // A pharmacy adds a medicine that has no picture yet -> looked up automatically
    const r = await call('POST', '/pharmacy/inventory', { token: S.ph, body: { name: 'Cetirizine', strength: '10mg', form: 'Tablets', price: 9, quantity: 50 } });
    assert.equal(r.status, 201, r.error);
    await lookup.drainPhotoQueue();
    const inv = await call('GET', '/pharmacy/inventory?q=Cetirizine', { token: S.ph });
    const item = inv.items[0];
    assert.ok(item.catalogueImageId, 'catalogue photo was filled automatically');
    assert.match(item.catalogueImageCredit, /Jane Photographer, CC BY-SA 4\.0, via Wikimedia Commons/);
    // Patients see it, with credit
    const med = await call('GET', `/medicines/${item.medicineId}/pharmacies`);
    assert.equal(med.medicine.imageId, item.catalogueImageId);
    assert.match(med.medicine.imageCredit, /Jane Photographer/);
    assert.ok(calls.some((u) => u.includes('Cetirizine%2010mg%20tablets') || u.includes('Cetirizine 10mg tablets') || u.includes('Cetirizine%2010mg')), 'downloaded the matching photo');

    // Suggestions exclude diagrams, combination products, non-free licences and other medicines
    const sug = await call('GET', `/pharmacy/inventory/${item.id}/photo-suggestions`, { token: S.ph });
    assert.equal(sug.status, 200, sug.error);
    assert.deepEqual(sug.suggestions.map((x) => x.title), ['Cetirizine 10mg tablets.jpg']);

    // Pharmacy picks a suggestion for its own stock item
    const pick = await call('POST', `/pharmacy/inventory/${item.id}/photo-from-suggestion`, { token: S.ph, body: sug.suggestions[0] });
    assert.equal(pick.status, 200, pick.error);
    assert.ok(pick.item.imageId);
    // Only Wikimedia addresses can be imported
    const evil = await call('POST', `/pharmacy/inventory/${item.id}/photo-from-suggestion`, { token: S.ph, body: { ...sug.suggestions[0], thumbUrl: 'http://169.254.169.254/latest' } });
    assert.equal(evil.status, 400);

    // Admin: bulk fill and status
    const st = await call('GET', '/admin/medicines/photo-status', { token: S.admin });
    assert.equal(st.status, 200);
    const fill = await call('POST', '/admin/medicines/fill-photos', { token: S.admin });
    assert.equal(fill.status, 200);
    await lookup.drainPhotoQueue();

    // Switching the feature off stops automatic lookups
    await call('PATCH', '/admin/features/auto_medicine_photos', { token: S.admin, body: { enabled: false } });
    assert.equal(await lookup.enqueuePhotoLookup([item.medicineId], { force: true }), 0);
  } finally {
    process.env.PHOTO_LOOKUP = 'off';
    lookup.setFetch((...a) => fetch(...a));
  }
});

test('every main screen loads on Postgres (dashboards, stats, subscription, admin lists)', async () => {
  const check = async (method, url, token, body) => {
    const r = await call(method, url, { token, body });
    assert.ok(!r.error && (typeof r.status !== 'number' || r.status < 400), `${method} ${url} -> ${r.status} ${r.error || ''}`);
    return r;
  };
  // patient app
  const home = await check('GET', '/home?lat=5.55&lng=-0.18');
  assert.ok(home.popularMedicines.length > 0);
  assert.equal(typeof home.popularMedicines[0].pharmacies, 'number');
  await check('GET', `/pharmacies/${S.phId}?lat=5.55&lng=-0.18`);
  await check('GET', '/pharmacies?q=test');
  await check('GET', '/config?app=patient');
  const notes = await check('GET', '/patient/notifications', S.pt);
  assert.ok(notes.notifications[0].createdAt, 'camelCase column names survive Postgres');
  await check('GET', '/patient/restock-alerts', S.pt);
  await check('GET', '/patient/favorites', S.pt);
  await check('PUT', `/patient/favorites/${S.phId}`, S.pt);
  await check('PUT', `/patient/favorites/${S.phId}`, S.pt); // twice is fine
  await check('PATCH', '/patient/me', S.pt, { address: 'Osu', lat: 5.55, lng: -0.18 });
  // pharmacy portal
  const dash = await check('GET', '/pharmacy/dashboard', S.ph);
  assert.equal(typeof dash.stats.ordersToday, 'number');
  assert.equal(typeof dash.stats.monthRevenue, 'number');
  await check('GET', '/pharmacy/orders?status=active', S.ph);
  await check('GET', '/pharmacy/orders?status=history', S.ph);
  const logs = await check('GET', '/pharmacy/inventory/import-logs', S.ph);
  assert.ok(logs.logs[0].createdAt);
  await check('GET', '/pharmacy/inventory?filter=low', S.ph);
  const sub = await check('GET', '/pharmacy/subscription', S.ph);
  const paid = await check('POST', '/pharmacy/subscription/pay', S.ph, { months: 3, method: 'momo', reference: 'TEST123' });
  assert.equal(paid.pharmacy.subscriptionStatus, 'active');
  assert.ok(new Date(paid.pharmacy.subscriptionExpiresAt) > new Date(Date.now() + 80 * 86400000));
  const sub2 = await check('GET', '/pharmacy/subscription', S.ph);
  assert.equal(sub2.payments.length, sub.payments.length + 1);
  await check('GET', '/pharmacy/sync-key', S.ph);
  await check('PATCH', '/pharmacy/me', S.ph, { bio: 'Updated bio', openingHours: 'Daily 8-8' });
  // admin console
  const stats = await check('GET', '/admin/stats', S.admin);
  assert.equal(typeof stats.patients, 'number');
  assert.ok(Array.isArray(stats.ordersByDay) && stats.ordersByDay.length > 0);
  assert.match(stats.ordersByDay[0].day, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(stats.topSearches.length > 0);
  await check('GET', '/admin/pharmacies', S.admin);
  await check('GET', `/admin/pharmacies/${S.phId}`, S.admin);
  const ext = await check('POST', `/admin/pharmacies/${S.phId}/subscription`, S.admin, { status: 'active', extendDays: 30 });
  assert.ok(new Date(ext.pharmacy.subscriptionExpiresAt) > new Date(paid.pharmacy.subscriptionExpiresAt));
  await check('GET', '/admin/patients?q=Ama', S.admin);
  await check('GET', '/admin/orders', S.admin);
  await check('GET', '/admin/complaints', S.admin);
  await check('GET', '/admin/features', S.admin);
  await check('POST', '/admin/announcements', S.admin, { title: 'Hello', body: 'Testing', audience: 'all' });
  await check('GET', '/admin/announcements', S.admin);
  await check('PATCH', '/admin/settings', S.admin, { trial_days: '14' });
  const settings = await check('GET', '/admin/settings', S.admin);
  assert.equal(settings.settings.trial_days, '14');
  await check('GET', '/admin/medicines?q=para', S.admin);
  await check('GET', '/admin/admins', S.admin);
  const audit = await check('GET', '/admin/audit', S.admin);
  assert.ok(audit.entries[0].createdAt);
  await check('GET', '/admin/notifications', S.admin);
});

test('automatic photos only use a pack photo, never adverts or street scenes', async () => {
  const { scoreCandidate } = await import('../src/lib/photoLookup.js');
  const base = { mime: 'image/jpeg', width: 800, thumbUrl: 'https://upload.wikimedia.org/x.jpg', license: 'CC0', description: '' };
  const para = { name: 'Paracetamol', strength: '500mg', form: 'Tablets' };
  const advert = { ...base, title: 'Panadol advertising column at Luas stop.jpg', description: 'Panadol soluble tablets' };
  assert.equal(scoreCandidate(advert, para), -1);
  const vague = { ...base, title: 'Panadol.jpg', description: 'Panadol Lemon soluble tablets on a pillar' };
  assert.ok(scoreCandidate(vague, para) > 0); // may be suggested to a person...
  assert.equal(vague.confident, false); // ...but never attached automatically
  const pack = { ...base, title: 'Paracetamol 500mg tablets blister.jpg' };
  scoreCandidate(pack, para);
  assert.equal(pack.confident, true);
});

test('admin can remove a wrong catalogue photo', async () => {
  const { token } = await call('POST', '/admin/auth/login', { body: { email: 'admin@test.gh', password: 'Admin@12345' } });
  const { medicines } = await call('GET', '/admin/medicines', { token });
  const id = medicines[0].id;
  const png = await (await import('sharp')).default({ create: { width: 40, height: 40, channels: 3, background: '#22aa66' } }).png().toBuffer();
  const form = new FormData();
  form.append('image', new Blob([png], { type: 'image/png' }), 'p.png');
  const up = await call('POST', `/admin/medicines/${id}/image`, { token, form });
  assert.equal(up.status, 200, up.error);
  const del = await call('DELETE', `/admin/medicines/${id}/image`, { token });
  assert.equal(del.status, 200, del.error);
  const med = await call('GET', `/medicines/${id}/pharmacies`);
  assert.equal(med.medicine.imageId, null);
});

test('patient preferences and saved addresses are kept on the account', async () => {
  const token = S.pt;
  const me0 = await call('GET', '/patient/me', { token });
  assert.deepEqual(me0.patient.preferences, { theme: 'system', textSize: 'normal', sort: 'distance', method: 'pickup' });
  const up = await call('PATCH', '/patient/me', { token, body: { preferences: { theme: 'dark', textSize: 'large', sort: 'price' } } });
  assert.equal(up.status, 200, up.error);
  assert.equal(up.patient.preferences.theme, 'dark');
  assert.equal(up.patient.preferences.method, 'pickup');
  const badPref = await call('PATCH', '/patient/me', { token, body: { preferences: { theme: 'neon' } } });
  assert.equal(badPref.status, 400);

  const a1 = await call('POST', '/patient/addresses', { token, body: { label: 'Home', address: '12 Badu Street, Osu', lat: 5.556, lng: -0.18 } });
  assert.equal(a1.status, 201, a1.error);
  assert.equal(a1.addresses[0].isDefault, true); // first address becomes the default
  const a2 = await call('POST', '/patient/addresses', { token, body: { label: 'Work', address: 'Airport City', lat: 5.6, lng: -0.17, isDefault: true } });
  assert.equal(a2.addresses.find((a) => a.isDefault).label, 'Work');
  assert.equal(a2.patient.address, 'Airport City');
  const work = a2.addresses.find((a) => a.label === 'Work');
  const del = await call('DELETE', `/patient/addresses/${work.id}`, { token });
  assert.equal(del.addresses.length, 1);
  assert.equal(del.addresses[0].isDefault, true);
  assert.equal(del.patient.address, '12 Badu Street, Osu');
});

test('pharmacy brand colour, cover photo and portal preferences', async () => {
  const token = S.ph;
  const bad1 = await call('PATCH', '/pharmacy/me', { token, body: { brandColor: '#ff00ff' } });
  assert.equal(bad1.status, 400);
  const ok = await call('PATCH', '/pharmacy/me', { token, body: { brandColor: '#1d5fa5', preferences: { theme: 'dark' } } });
  assert.equal(ok.status, 200, ok.error);
  assert.equal(ok.pharmacy.brandColor, '#1d5fa5');
  assert.equal(ok.pharmacy.preferences.theme, 'dark');
  const png = await (await import('sharp')).default({ create: { width: 1600, height: 900, channels: 3, background: '#1d5fa5' } }).png().toBuffer();
  const form = new FormData();
  form.append('image', new Blob([png], { type: 'image/png' }), 'cover.png');
  const cov = await call('POST', '/pharmacy/me/cover', { token, form });
  assert.equal(cov.status, 200, cov.error);
  assert.ok(cov.pharmacy.coverImageId);
  const pub = await call('GET', `/pharmacies/${S.phId}`);
  if (pub.status === 200) { assert.equal(pub.pharmacy.brandColor, '#1d5fa5'); assert.ok(pub.pharmacy.coverImageId); }
  const rm = await call('DELETE', '/pharmacy/me/cover', { token });
  assert.equal(rm.pharmacy.coverImageId, null);
});

test('health assistant: looks up real stock with tools and returns medicine cards', async () => {
  const assistant = await import('../src/lib/assistant.js');

  // Not set up: no key and no client.
  delete process.env.ANTHROPIC_API_KEY;
  assistant.setClient(null);
  let cfg = await call('GET', '/config?app=patient');
  assert.equal(cfg.features.health_assistant, false, 'hidden until the server has a Claude API key');
  const off = await call('POST', '/patient/assistant/chat', { token: S.pt, body: { messages: [{ role: 'user', content: 'hi' }] } });
  assert.equal(off.status, 503);

  // The tool itself reads live stock, nearest first, with price and prescription status.
  const direct = await assistant.searchMedicineStock('paracetamol', { lat: 5.55, lng: -0.18 });
  const para = direct.result.medicines[0];
  assert.match(para.name, /paracetamol/i);
  assert.equal(para.inStockAt[0].name, 'Test Pharmacy');
  assert.ok(para.inStockAt[0].priceGhs > 0 && para.inStockAt[0].distanceKm < 2);
  assert.equal(direct.cards[0].type, 'medicine');

  // A fake Claude: first asks for the stock tool, then answers using what it got back.
  const seen = [];
  assistant.setClient({ beta: { messages: { create: async (req) => {
    seen.push({ ...req, messages: [...req.messages] });
    const last = req.messages[req.messages.length - 1];
    if (typeof last.content === 'string') {
      return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu_1', name: 'search_medicine_stock', input: { query: 'paracetamol' } }] };
    }
    const data = JSON.parse(last.content[0].content);
    const p = data.medicines[0].inStockAt[0];
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: `You can get it at ${p.name} for GH₵ ${p.priceGhs}.` }] };
  } } } });
  process.env.ANTHROPIC_API_KEY = 'test';
  cfg = await call('GET', '/config?app=patient');
  assert.equal(cfg.features.health_assistant, true);

  const r = await call('POST', '/patient/assistant/chat', { token: S.pt, body: {
    lat: 5.55, lng: -0.18,
    messages: [{ role: 'assistant', content: 'Hello!' }, { role: 'user', content: 'I have a headache, where can I buy paracetamol?' }],
  } });
  assert.equal(r.status, 200, r.error);
  assert.match(r.reply, /Test Pharmacy/);
  assert.ok(r.cards.some((c) => c.type === 'medicine' && /paracetamol/i.test(c.name)));
  // Leading assistant turns are dropped; patient context is added to the first user turn, not the cached system prompt.
  assert.equal(seen[0].messages[0].role, 'user');
  assert.match(seen[0].messages[0].content, /About the patient/);
  assert.ok(!seen[0].system.includes('Ama') && !seen[0].system.includes('About the patient'));
  assert.equal(seen[0].messages.length, 1);
  assert.equal(seen[1].messages[2].content[0].tool_use_id, 'tu_1', 'tool results go back in one user message');

  // Bad input and the admin switch.
  const empty = await call('POST', '/patient/assistant/chat', { token: S.pt, body: { messages: [] } });
  assert.equal(empty.status, 400);
  await call('PATCH', '/admin/features/health_assistant', { token: S.admin, body: { enabled: false } });
  const blocked = await call('POST', '/patient/assistant/chat', { token: S.pt, body: { messages: [{ role: 'user', content: 'hi' }] } });
  assert.equal(blocked.status, 403);
  await call('PATCH', '/admin/features/health_assistant', { token: S.admin, body: { enabled: true } });
  const noAuth = await call('POST', '/patient/assistant/chat', { body: { messages: [{ role: 'user', content: 'hi' }] } });
  assert.equal(noAuth.status, 401);

  assistant.setClient(null);
  delete process.env.ANTHROPIC_API_KEY;
});

test('health assistant also works with Gemini (for testing on the free tier)', async () => {
  const assistant = await import('../src/lib/assistant.js');
  delete process.env.ANTHROPIC_API_KEY;
  assistant.setClient(null);
  process.env.GEMINI_API_KEY = 'test';
  assert.equal(assistant.provider(), 'gemini');
  const cfg = await call('GET', '/config?app=patient');
  assert.equal(cfg.features.health_assistant, true);

  const seen = [];
  assistant.setGeminiClient({ models: { generateContent: async (req) => {
    seen.push({ ...req, contents: [...req.contents] });
    const last = req.contents[req.contents.length - 1];
    if (last.parts[0].text) {
      const fc = { id: 'fc1', name: 'search_medicine_stock', args: { query: 'paracetamol' } };
      return { functionCalls: [fc], candidates: [{ content: { role: 'model', parts: [{ functionCall: fc, thoughtSignature: 'sig' }] } }] };
    }
    const out = last.parts[0].functionResponse.response.output;
    const p = out.medicines[0].inStockAt[0];
    return { functionCalls: undefined, text: `Try ${p.name}, GH₵ ${p.priceGhs}.` };
  } } });

  const r = await call('POST', '/patient/assistant/chat', { token: S.pt, body: { lat: 5.55, lng: -0.18, messages: [{ role: 'user', content: 'Where is paracetamol?' }] } });
  assert.equal(r.status, 200, r.error);
  assert.match(r.reply, /Test Pharmacy/);
  assert.ok(r.cards.some((c) => c.type === 'medicine'));
  assert.equal(seen[0].config.tools[0].functionDeclarations.length, 2);
  assert.match(seen[0].config.systemInstruction, /MedFinder Health Assistant/);
  assert.equal(seen[1].contents[1].parts[0].thoughtSignature, 'sig', "the model's turn goes back unchanged");
  assert.equal(seen[1].contents[2].parts[0].functionResponse.id, 'fc1');

  assistant.setGeminiClient(null);
  delete process.env.GEMINI_API_KEY;
});

test('health assistant: a busy Gemini model falls back to the next one; errors stay friendly', async () => {
  const assistant = await import('../src/lib/assistant.js');
  process.env.GEMINI_API_KEY = 'test';
  const tried = [];
  assistant.setGeminiClient({ models: { generateContent: async (req) => {
    tried.push(req.model);
    if (req.model === assistant.GEMINI_MODEL) throw Object.assign(new Error('{"error":{"code":503,"message":"high demand"}}'), { status: 503 });
    return { text: 'Rest and drink water.' };
  }, list: async () => [
    { name: 'models/gemini-9-flash-tts', supportedActions: ['generateContent'] },
    { name: 'models/gemini-2-flash-lite', supportedActions: ['generateContent'] },
    { name: 'models/gemini-2-flash', supportedActions: ['generateContent'] },
    { name: 'models/text-embedding-9', supportedActions: ['embedContent'] },
  ] } });
  const ok = await call('POST', '/patient/assistant/chat', { token: S.pt, body: { messages: [{ role: 'user', content: 'headache' }] } });
  assert.equal(ok.status, 200, ok.error);
  assert.equal(ok.reply, 'Rest and drink water.');
  assert.deepEqual(tried, [assistant.GEMINI_MODEL, 'gemini-2-flash'], 'asks Google for models and picks a full Flash model, not TTS or lite');

  assistant.setGeminiClient({ models: { generateContent: async () => { throw Object.assign(new Error('{"error":{"code":503}}'), { status: 503 }); }, list: async () => [] } });
  const busy = await call('POST', '/patient/assistant/chat', { token: S.pt, body: { messages: [{ role: 'user', content: 'headache' }] } });
  assert.equal(busy.status, 503);
  assert.match(busy.error, /busy right now/);
  assert.ok(!busy.error.includes('{'), 'no raw provider error');

  assistant.setGeminiClient(null);
  delete process.env.GEMINI_API_KEY;
});
