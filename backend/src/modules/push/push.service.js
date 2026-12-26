// Sends a notification to every device of one person. Never throws; never holds up the caller.
const ORDER_TYPES = new Set(['order', 'refund', 'new_order', 'order_cancelled', 'low_stock']);
export const channelFor = (type) => (ORDER_TYPES.has(type) ? 'orders' : 'updates');

/** What a lock screen may show: no prescription or insurance details. */
export function lockScreenText({ type, title, body, data }) {
  if (type === 'prescription_checked' || type === 'prescription_rejected') {
    const code = data?.code ?? String(title ?? '').match(/MF-[A-Z0-9]+/)?.[0];
    return { title: code ? `Update on order ${code}` : 'Update on your order', body: "Open MedFinder to see the pharmacist's note." };
  }
  if (type === 'insurance') return { title: 'Insurance card update', body: 'Open MedFinder to see the result.' };
  return { title, body };
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r('error'), ms).unref?.())]);

export function createPushService({ repo, getSenders, timeoutMs = 10_000, log = console }) {
  const attempt = async (sender, device, payload) => {
    try { return await withTimeout(sender.send(device, payload), timeoutMs); } catch { return 'error'; }
  };
  return {
    async send(recipientType, recipientId, { type, title, body, data }) {
      const devices = await repo.list(recipientType, recipientId);
      if (!devices.length) return { sent: 0, removed: 0 };
      const senders = getSenders();
      const text = lockScreenText({ type, title, body, data });
      const payload = { ...text, channel: channelFor(type), data: Object.fromEntries(Object.entries({ ...(data ?? {}), type }).map(([k, v]) => [k, String(v)])) };
      let sent = 0; let removed = 0;
      await Promise.all(devices.map(async (d) => {
        const sender = senders[d.kind];
        if (!sender) return; // e.g. phones while Firebase isn't set up
        let r = await attempt(sender, d, payload);
        if (r === 'error') r = await attempt(sender, d, payload); // one retry
        if (r === 'ok') sent++;
        else if (r === 'gone') { await repo.removeToken(d.token); removed++; }
        else log.warn?.(`push: ${d.kind} send failed for ${recipientType}:${recipientId}`);
      }));
      return { sent, removed };
    },
  };
}
