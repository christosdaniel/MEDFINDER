// /api/patient/insurance (signed-in patients) and /api/admin/insurance (admins).
import { Router } from 'express';
import multer from 'multer';
import { MAX_BYTES } from '../files/files.service.js';
import { insurance } from './index.js';

const cardUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 2 } })
  .fields([{ name: 'front', maxCount: 1 }, { name: 'back', maxCount: 1 }]);

export function patientInsuranceRoutes() {
  const r = Router();
  r.get('/', async (req, res) => res.json({ card: await insurance.forPatient(req.user.id) }));
  r.post('/', cardUpload, async (req, res) => {
    const card = await insurance.add(req.user.id, req.body, req.files?.front?.[0], req.files?.back?.[0], { ip: req.ip });
    res.status(201).json({ card });
  });
  r.delete('/', async (req, res) => { await insurance.remove(req.user.id, { ip: req.ip }); res.json({ ok: true }); });
  return r;
}

export function adminInsuranceRoutes() {
  const r = Router();
  r.get('/', async (req, res) => res.json({ cards: await insurance.list({ status: req.query.status }) }));
  r.post('/:id/decision', async (req, res) => res.json({ card: await insurance.decide(req.user.id, req.params.id, req.body, { ip: req.ip }) }));
  return r;
}
