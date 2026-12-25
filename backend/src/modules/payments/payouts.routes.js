// /api/pharmacy/payouts — the pharmacy's payout account and the payments it received.
import { Router } from 'express';
import { db } from '../../db.js';
import { rateLimit } from '../../lib/auth.js';

export function payoutRoutes({ payouts }) {
  const r = Router();
  const me = (req) => db.get('SELECT * FROM pharmacies WHERE id = ?', req.user.id);
  r.get('/banks', async (req, res) => res.json({ banks: await payouts.banks(String(req.query.type || 'mobile_money')) }));
  r.post('/resolve', async (req, res) => res.json(await payouts.resolve({ bankCode: String(req.body?.bankCode || ''), accountNumber: String(req.body?.accountNumber || '').replace(/\s/g, '') })));
  r.get('/account', async (req, res) => res.json({ account: await payouts.account(req.user.id) }));
  r.put('/account', rateLimit({ windowMs: 15 * 60_000, max: 10 }), async (req, res) => res.json({ account: await payouts.save(await me(req), req.body, { ip: req.ip }) }));
  r.get('/payments', async (req, res) => res.json({ payments: await payouts.received(req.user.id) }));
  return r;
}
