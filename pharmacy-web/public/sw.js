// Shows MedFinder notifications from our server (Web Push) and opens the right page when one is clicked.
// The same file serves the pharmacy portal and the admin console.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

const scope = self.registration.scope; // e.g. https://…/MEDFINDER/pharmacy/
function routeFor(d = {}) {
  const id = /^\d+$/.test(String(d.orderId || '')) ? d.orderId : null;
  if ((d.type === 'new_order' || d.type === 'order_cancelled') && id) return `orders/${id}`;
  if (d.type === 'low_stock') return 'stock';
  if (d.type === 'pharmacy_request') return 'pharmacies';
  return '';
}

self.addEventListener('push', (e) => {
  let p = {};
  try { p = e.data ? e.data.json() : {}; } catch { p = { body: e.data && e.data.text() }; }
  const data = p.data || {};
  e.waitUntil(self.registration.showNotification(p.title || 'MedFinder', {
    body: p.body || '',
    data,
    icon: `${scope}logo.png`,
    badge: `${scope}favicon.png`,
    tag: data.orderId ? `order-${data.orderId}-${data.type}` : undefined,
    requireInteraction: data.type === 'new_order', // a new order stays until someone looks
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
