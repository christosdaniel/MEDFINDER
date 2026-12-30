// Captures real MedFinder screens for the ad (light mode, iPhone-sized, 3x).
const { chromium, devices } = require('playwright');
const sharp = require('/home/user/MEDFINDER/node_modules/sharp');
const B = 'http://localhost:4000/api'; const APP = 'http://localhost:8081';
const out = process.argv[2];
const j = async (method, path, body, token) => (await fetch(B + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })).json();
(async () => {
  const COARTEM = 3;
  require('fs').writeFileSync(`${out}/../card.png`, await sharp({ create: { width: 300, height: 190, channels: 3, background: '#2a7' } }).png().toBuffer());
  const phone = '024' + String(Date.now()).slice(-7); const email = `akosua${Date.now()}@example.com`;
  const reg = await j('POST', '/patient/auth/register', { firstName: 'Akosua', lastName: 'Owusu', phone, email, password: 'Kenkey2024', acceptTerms: true });
  const token = (await j('POST', '/patient/auth/verify-email', { email, code: reg.devOtp })).token;
  const ph = await j('POST', '/pharmacy/auth/login', { email: 'adompharmacy@demo.medfinder.gh', password: 'Pharmacy@123' });
  const inv = (await j('GET', '/pharmacy/inventory', null, ph.token)).items;
  const coartem = inv.find((i) => i.medicineId === COARTEM || i.name === 'Coartem');
  if (coartem) await j('PATCH', `/pharmacy/inventory/${coartem.id}`, { discount: { kind: 'percent', value: 15, for: 'insured' } }, ph.token);

  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 14'], deviceScaleFactor: 3, colorScheme: 'light' });
  const place = { lat: 5.5571, lng: -0.1818, label: 'Osu', address: 'Oxford Street, Osu, Accra' };
  await ctx.addInitScript(([t, pl]) => { if (window !== window.top) return; if (!sessionStorage.getItem('seeded')) { localStorage.setItem('mf_patient_token', t); localStorage.setItem('mf_place', JSON.stringify(pl)); localStorage.removeItem('mf_cart'); localStorage.setItem('mf_a2hs_off', String(Date.now())); sessionStorage.setItem('seeded', '1'); } }, [token, place]);
  const m = await ctx.newPage(); const errs = []; m.on('pageerror', (e) => errs.push(e.message));
  const w = (ms = 1500) => m.waitForTimeout(ms);
  const v = (t) => m.getByText(t, { exact: false }).filter({ visible: true });
  const shot = (n) => m.screenshot({ path: `${out}/${n}.png` });

  // Insurance card, approved by an admin, so insured prices show.
  await m.goto(APP + '/insurance'); await w(4000);
  await m.getByRole('button', { name: 'Add card' }).filter({ visible: true }).first().click(); await w(1000);
  await v('NHIS').first().click();
  await m.getByPlaceholder('As printed on the card').filter({ visible: true }).first().fill('NHIS-204 118');
  await m.getByPlaceholder('YYYY-MM-DD').filter({ visible: true }).first().fill('2030-06-30');
  const [fc] = await Promise.all([m.waitForEvent('filechooser'), v('Photo of the front').first().click()]);
  await fc.setFiles(`${out}/../card.png`); await w(1500);
  await m.getByRole('button', { name: 'Send for checking' }).filter({ visible: true }).first().click(); await w(3000);
  const ad = await j('POST', '/admin/auth/login', { email: 'admin@medfinder.gh', password: 'Admin@123' });
  const card = (await j('GET', '/admin/insurance?status=pending', null, ad.token)).cards.find((c) => c.patient.phone.endsWith(phone.slice(-7)));
  await j('POST', `/admin/insurance/${card.id}/decision`, { decision: 'approve' }, ad.token);

  await m.goto(APP + '/'); await w(6000); await shot('01-home');
  await m.goto(APP + '/search'); await w(3000);
  await m.getByRole('textbox').filter({ visible: true }).first().fill('Coartem'); await w(3500); await shot('02-search');
  await m.goto(APP + `/medicine/${COARTEM}`); await w(5000); await shot('03-compare');
  await m.goto(APP + '/pharmacy/1'); await w(5000);
  const addBtn = m.getByLabel('Add Coartem', { exact: false }).filter({ visible: true }).first();
  await addBtn.scrollIntoViewIfNeeded(); await m.mouse.wheel(0, 120); await w(800); await shot('04-pharmacy');
  await addBtn.click(); await w(1200); await shot('05-added');
  await m.goto(APP + '/checkout'); await w(4500); await shot('06-checkout');
  await m.goto(APP + '/prescription/new'); await w(3500); await shot('08-prescription');
  // A real order, accepted by the pharmacy.
  const o = await j('POST', '/patient/orders', { pharmacyId: 1, method: 'pickup', paymentMethod: 'cash', items: [{ medicineId: COARTEM, quantity: 1 }] }, token);
  await j('POST', `/pharmacy/orders/${o.order.id}/status`, { status: 'accepted' }, ph.token);
  await m.goto(APP + `/order/${o.order.id}`); await w(5000); await shot('07-order');
  console.log(JSON.stringify({ order: o.order?.code, errs }));
  if (coartem) await j('PATCH', `/pharmacy/inventory/${coartem.id}`, { discount: null }, ph.token);
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.slice(0, 300)); process.exit(1); });
