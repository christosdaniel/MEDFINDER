// Shows MedFinder notifications from our server (Web Push) in the patient web app,
// and opens the right screen when one is tapped. Routes match lib/push-routes.ts.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

const scope = self.registration.scope; // e.g. https://…/MEDFINDER/app/
const ORDER_TYPES = ['order', 'refund', 'prescription_checked', 'prescription_rejected'];
const id = (v) => (/^\d+$/.test(String(v ?? '')) ? String(v) : null);
function routeFor(d = {}) {
  if (ORDER_TYPES.includes(d.type) && id(d.orderId)) return `order/${id(d.orderId)}`;
  if (d.type === 'insurance') return 'insurance';
  if (d.type === 'restock' && id(d.medicineId)) return `medicine/${id(d.medicineId)}`;
  return 'notifications';
}

self.addEventListener('push', (e) => {
  let p = {};
  try { p = e.data ? e.data.json() : {}; } catch { p = { body: e.data && e.data.text() }; }
  const data = p.data || {};
  e.waitUntil(self.registration.showNotification(p.title || 'MedFinder', {
    body: p.body || '',
    data,
    icon: `${scope}icon-192.png`,
    badge: `${scope}icon-192.png`,
    tag: data.orderId ? `order-${data.orderId}-${data.type}` : undefined,
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = scope + routeFor(e.notification.data);
  e.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const tab = tabs.find((c) => c.url.startsWith(scope));
    if (tab) { await tab.focus(); if ('navigate' in tab) await tab.navigate(url).catch(() => {}); return; }
    await self.clients.openWindow(url);
  })());
});
