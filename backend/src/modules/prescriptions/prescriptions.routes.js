// /api/patient/prescriptions (signed-in patients only; mounted after requireAuth).
import { Router } from 'express';
import { privateUpload } from '../files/files.routes.js';
import { notFound } from '../../lib/http.js';
import { files } from '../files/index.js';
import { prescriptions, matchPharmacies, reader } from './index.js';
import { insurance } from '../insurance/index.js';

export function prescriptionRoutes() {
  const r = Router();
  r.get('/', async (req, res) => res.json({ prescriptions: await prescriptions.list(req.user.id) }));
  r.post('/match', async (req, res) => {
    const { items, lat, lng } = req.body || {};
    res.json({ results: await matchPharmacies({ items, lat, lng, insured: await insurance.isInsured(req.user.id) }) });
  });
  r.post('/:id/read', async (req, res) => {
    const rx = await prescriptions.get(req.user.id, req.params.id);
    if (!rx) throw notFound('Prescription not found');
    if (!reader.available()) return res.json({ available: false });
    const f = await files.open({ id: rx.file_id, user: req.user, ip: req.ip });
    let items = [];
    try { items = await reader.read(f.buffer, f.mime); } catch (e) { console.error('Prescription reading failed:', e.message); }
    res.json({ available: true, items });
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
