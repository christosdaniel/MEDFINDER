// /api/<role>/privacy (signed in): accept the current policy; patients download their data.
import { Router } from 'express';
import { privacy } from './index.js';

export function privacyRoutes(role) {
  const r = Router();
  r.post('/accept', async (req, res) => { await privacy.accept(role, req.user.id, req.body?.version); res.json({ ok: true }); });
  if (role === 'patient') {
    r.get('/export', async (req, res) => {
      const data = await privacy.exportPatient(req.user.id, { ip: req.ip });
      res.set({ 'Content-Disposition': `attachment; filename="medfinder-data-${data.exportedAt.slice(0, 10)}.json"`, 'Cache-Control': 'no-store' });
      res.json(data);
    });
  }
  return r;
}
