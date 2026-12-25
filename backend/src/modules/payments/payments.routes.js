// /api/payments — where the gateway sends the patient back, and (outside production, with the
// stand-in gateway only) a local checkout page. The webhook is mounted in app.js on the raw body.
import express, { Router } from 'express';

const page = (res, title, body) => {
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
  res.type('html').send(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font-family:Arial,sans-serif;max-width:420px;margin:48px auto;padding:0 20px;color:#1b2620}button{font-size:17px;padding:14px 18px;border-radius:12px;border:0;margin:6px 0;width:100%}
.pay{background:#0f5132;color:#fff}.fail{background:#f1f3f2}</style></head><body>${body}</body></html>`);
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function paymentRoutes({ payments, repo, getGateway }) {
  const r = Router();
  r.get('/return', async (req, res) => {
    const ref = String(req.query.reference || req.query.trxref || '');
    const to = await payments.returnTarget(ref);
    if (to && payments.isAllowedReturn(to)) return res.redirect(302, to);
    page(res, 'MedFinder', '<h2>Thanks</h2><p>You can go back to the MedFinder app.</p>');
  });
  r.get('/fake/checkout', async (req, res) => {
    if (getGateway()?.name !== 'fake') return res.status(404).json({ error: 'Endpoint not found' });
    const p = await repo.byReference(String(req.query.reference || ''));
    if (!p) return res.status(404).json({ error: 'Payment not found' });
    const form = (outcome, cls, label) => `<form method="post" action="complete"><input type="hidden" name="reference" value="${esc(p.reference)}"><input type="hidden" name="outcome" value="${outcome}"><button class="${cls}">${label}</button></form>`;
    page(res, 'Test payment', `<h2>Test payment</h2><p>This stands in for Paystack while testing. No real money moves.</p>
${form('success', 'pay', `Pay GH₵ ${(p.amount_pesewas / 100).toFixed(2)}`)}${form('fail', 'fail', 'Payment fails')}`);
  });
  r.post('/fake/complete', express.urlencoded({ extended: false }), async (req, res) => {
    const g = getGateway();
    if (g?.name !== 'fake') return res.status(404).json({ error: 'Endpoint not found' });
    const ref = String(req.body?.reference || '');
    if (!g.has(ref)) return res.status(404).json({ error: 'Payment not found' });
    g.complete(ref, { success: req.body?.outcome === 'success' });
    res.redirect(302, `/api/payments/return?reference=${encodeURIComponent(ref)}`);
  });
  return r;
}
