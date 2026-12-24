// GET /api/files/:id: any signed-in role; the policy decides. Never cached.
import { Router } from 'express';
import multer from 'multer';
import { requireAuth } from '../../lib/auth.js';
import { files } from './index.js';
import { MAX_BYTES } from './files.service.js';

/** Upload middleware for private files (memory only, never written to disk). */
export const privateUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } }).single('file');

export function filesRoutes() {
  const r = Router();
  r.get('/:id', requireAuth(), async (req, res) => {
    const f = await files.open({ id: req.params.id, user: req.user, ip: req.ip });
    res.set({ 'Content-Type': f.mime, 'Cache-Control': 'no-store', 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff' });
    res.send(f.buffer);
  });
  return r;
}
