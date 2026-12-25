// /api/patient/prescriptions (signed-in patients only; mounted after requireAuth).
import { Router } from 'express';
import { privateUpload } from '../files/files.routes.js';
import { prescriptions, matchPharmacies } from './index.js';

export function prescriptionRoutes() {
  const r = Router();
  r.get('/', async (req, res) => res.json({ prescriptions: await prescriptions.list(req.user.id) }));
  r.post('/match', async (req, res) => {
    const { items, lat, lng } = req.body || {};
    res.json({ results: await matchPharmacies({ items, lat, lng }) });
  });
  r.post('/', privateUpload, async (req, res) => {
    res.status(201).json({ prescription: await prescriptions.create(req.user.id, req.file, req.body?.label) });
  });
  r.delete('/:id', async (req, res) => {
    await prescriptions.remove(req.user.id, req.params.id);
    res.json({ ok: true });
  });
  return r;
}
