// Public place search (signed-out patients browse too). Nothing about the search is logged or stored.
import { Router } from 'express';
import { asyncH, bad } from '../../lib/http.js';
import { rateLimit } from '../../lib/auth.js';

const SESSION = /^[A-Za-z0-9-]{1,64}$/;
const ID = /^[A-Za-z0-9_-]{1,300}$/;
const num = (v, min, max) => {
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw bad('Invalid location');
  return n;
};
const session = (s) => { if (!SESSION.test(String(s ?? ''))) throw bad('Invalid search session'); return String(s); };

export function placesRoutes({ places }) {
  const r = Router();
  const limit = () => rateLimit({ windowMs: 60_000, max: 60 });
  r.get('/suggest', limit(), asyncH(async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    if (q.length < 3 || q.length > 100) throw bad('Type at least 3 letters');
    const lat = num(req.query.lat, -90, 90), lng = num(req.query.lng, -180, 180);
    res.json({ suggestions: await places.suggest({ q, lat: lng === undefined ? undefined : lat, lng: lat === undefined ? undefined : lng, session: session(req.query.session) }) });
  }));
  r.get('/details', limit(), asyncH(async (req, res) => {
    const id = String(req.query.id ?? '');
    if (!ID.test(id)) throw bad('Choose a place from the list');
    res.json({ place: await places.details({ id, session: session(req.query.session) }) });
  }));
  r.get('/reverse', limit(), asyncH(async (req, res) => {
    const lat = num(req.query.lat, -90, 90), lng = num(req.query.lng, -180, 180);
    if (lat === undefined || lng === undefined) throw bad('Invalid location');
    res.json(await places.reverse({ lat, lng }));
  }));
  return r;
}
