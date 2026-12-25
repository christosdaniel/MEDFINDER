// A stand-in for Paystack in tests and local runs without a key. Payments are completed on a
// local checkout page (or by tests with complete()). Never used in production.
import crypto from 'node:crypto';

export function fakeGateway() {
  const tx = new Map();
  const g = {
    name: 'fake',
    calls: [],
    failRefunds: false,
    refundResult: 'processed',
    async initialize(args) {
      g.calls.push({ op: 'initialize', args });
      tx.set(args.reference, { amount: args.amount, status: 'pending' });
      const base = args.callbackUrl.replace(/\/payments\/return.*$/, '');
      return { url: `${base}/payments/fake/checkout?reference=${encodeURIComponent(args.reference)}` };
    },
    async verify(reference) {
      const t = tx.get(reference);
      if (!t) return { status: 'failed', amount: 0, currency: 'GHS', fees: null, channel: null, paidAt: null };
      return { status: t.status, amount: t.paidAmount ?? t.amount, currency: t.currency || 'GHS', fees: t.status === 'success' ? Math.round((t.paidAmount ?? t.amount) * 0.0195) : null,
        channel: t.status === 'success' ? 'mobile_money' : null, paidAt: t.paidAt || null };
    },
    /** Tests and the local checkout page: finish a payment (optionally with a different amount or currency). */
    complete(reference, { success = true, amount, currency } = {}) {
      const t = tx.get(reference) || { amount: amount ?? 0 };
      tx.set(reference, { ...t, status: success ? 'success' : 'failed', paidAmount: amount ?? t.amount, currency: currency || 'GHS', paidAt: t.paidAt || new Date().toISOString() });
    },
    has: (reference) => tx.has(reference),
    async refund(reference) {
      g.calls.push({ op: 'refund', args: { reference } });
      if (g.failRefunds) throw new Error('Refund refused');
      return { status: g.refundResult };
    },
    async listBanks(type) {
      return type === 'bank' ? [{ code: 'GCB', name: 'GCB Bank' }, { code: 'ECO', name: 'Ecobank Ghana' }]
        : [{ code: 'MTN', name: 'MTN Mobile Money' }, { code: 'VOD', name: 'Telecel Cash' }, { code: 'ATL', name: 'AirtelTigo Money' }];
    },
    async resolveAccount({ accountNumber }) { return { accountName: `Test Account ${String(accountNumber).slice(-4)}` }; },
    async createSubaccount(args) { g.calls.push({ op: 'createSubaccount', args }); return { code: `ACCT_fake_${crypto.randomBytes(4).toString('hex')}` }; },
    async updateSubaccount(code, args) { g.calls.push({ op: 'updateSubaccount', args: { code, ...args } }); return { code }; },
    checkSignature(rawBody, signature) {
      const want = crypto.createHmac('sha512', 'fake').update(rawBody || '').digest('hex');
      return signature === want;
    },
  };
  return g;
}
