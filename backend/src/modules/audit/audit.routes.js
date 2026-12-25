// Admin: read the audit log, and reset a user's two-step login (lost phone).
import { Router } from 'express';
import { bad } from '../../lib/http.js';
import { bus } from '../../core/events.js';
import { identity } from '../identity/index.js';

export function auditRoutes(repo) {
  const r = Router();
  r.get('/audit', async (req, res) => {
    const { actorType, action, from, to, limit } = req.query;
    const date = (d) => (d && /^\d{4}-\d{2}-\d{2}/.test(String(d)) ? String(d).slice(0, 10) : undefined);
    res.json({ entries: await repo.list({ actorType: actorType || undefined, action: action || undefined, from: date(from), to: date(to), limit }) });
  });
  r.post('/users/:type/:id/reset-2fa', async (req, res) => {
    const { type } = req.params; const id = Number(req.params.id);
    if (!['patient', 'pharmacy', 'admin'].includes(type) || !Number.isInteger(id)) throw bad('Unknown account');
    if (!(await identity.repo.getAccount(type, id))) throw bad('Unknown account');
    await identity.totp.disable(type, id, { by: { type: 'admin', id: req.user.id } });
    await bus.emit('admin.reset_2fa', { actorType: 'admin', actorId: req.user.id, target: `${type}:${id}`, ip: req.ip });
    res.json({ ok: true });
  });
  return r;
}
