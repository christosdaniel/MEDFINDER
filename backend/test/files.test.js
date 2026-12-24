// Private files (prescriptions, insurance cards): encrypted at rest, access-checked.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import sharp from 'sharp';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
process.env.PHOTO_LOOKUP = 'off';
process.env.DATA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { createApp } = await import('../src/app.js');
const { db, dbReady, closeDb } = await import('../src/db.js');
const { identity } = await import('../src/modules/identity/index.js');
const { files } = await import('../src/modules/files/index.js');
const { createFileService } = await import('../src/modules/files/files.service.js');
const { createFilesRepo } = await import('../src/modules/files/files.repository.js');
const { createPolicies } = await import('../src/modules/files/policies.js');
const { createEventBus } = await import('../src/core/events.js');

let server, base, owner, other, admin;
const token = async (type, id) => (await identity.sessions.start({ accountType: type, accountId: id })).token;
before(async () => {
  await dbReady;
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  const mk = async (phone) => (await db.get(`INSERT INTO patients (first_name, last_name, phone, password_hash) VALUES ('P','Q',?, 'x') RETURNING id`, phone)).id;
  owner = await mk('+233201000001'); other = await mk('+233201000002');
  admin = (await db.get(`INSERT INTO admins (name, email, password_hash) VALUES ('A','a@x.gh','x') RETURNING id`)).id;
});
after(async () => { server.close(); await closeDb(); });

const jpegWithExif = () => sharp({ create: { width: 40, height: 30, channels: 3, background: '#ff0000' } })
  .jpeg().withExif({ IFD0: { Make: 'TestCam', Model: 'Secret GPS Phone' } }).toBuffer();
const upload = async (buffer, mimetype = 'image/jpeg') => files.store({ kind: 'prescription', ownerType: 'patient', ownerId: owner, file: { buffer, mimetype, size: buffer.length } });

test('stored file is encrypted at rest', async () => {
  const { id } = await upload(await jpegWithExif());
  assert.match(id, /^[0-9a-f-]{36}$/);
  const row = await db.get('SELECT ciphertext, mime FROM private_files WHERE id = ?', id);
  assert.equal(row.mime, 'image/jpeg');
  assert.ok(!Buffer.from(row.ciphertext).subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])));
  assert.ok(!Buffer.from(row.ciphertext).includes(Buffer.from('JFIF')));
});

test('photo EXIF is stripped', async () => {
  const original = await jpegWithExif();
  assert.ok((await sharp(original).metadata()).exif, 'fixture has EXIF');
  const { id } = await upload(original);
  const { buffer } = await files.open({ id, user: { role: 'patient', id: owner } });
  const meta = await sharp(buffer).metadata();
  assert.equal(meta.exif, undefined);
  assert.ok(!buffer.includes(Buffer.from('TestCam')));
});

test('owner and admin can open, another patient gets 404', async () => {
  const { id } = await upload(await jpegWithExif());
  const get = async (t) => fetch(`${base}/files/${id}`, { headers: { Authorization: `Bearer ${t}` } });
  const mine = await get(await token('patient', owner));
  assert.equal(mine.status, 200);
  assert.equal(mine.headers.get('content-type'), 'image/jpeg');
  assert.equal(mine.headers.get('cache-control'), 'no-store');
  assert.equal((await get(await token('admin', admin))).status, 200);
  assert.equal((await get(await token('patient', other))).status, 404);
  assert.equal((await fetch(`${base}/files/${id}`)).status, 401);
  assert.equal((await get(await token('patient', owner)).then(() => fetch(`${base}/files/00000000-0000-0000-0000-000000000000`, { headers: { Authorization: `Bearer ${'x'}` } }))).status, 401);
});

test('PDF accepted, a .exe renamed to .pdf refused, oversize refused', async () => {
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF');
  const ok = await upload(pdf, 'application/pdf');
  const back = await files.open({ id: ok.id, user: { role: 'patient', id: owner } });
  assert.equal(back.mime, 'application/pdf');
  assert.ok(back.buffer.equals(pdf));
  const exe = Buffer.concat([Buffer.from('MZ'), crypto.randomBytes(200)]);
  await assert.rejects(upload(exe, 'application/pdf'), (e) => e.status === 400 && /JPEG, PNG, HEIC or PDF/.test(e.message));
  const big = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(8 * 1024 * 1024)]);
  await assert.rejects(upload(big, 'application/pdf'), (e) => e.status === 400 && /8 MB/.test(e.message));
});

test('refuses to store without DATA_ENCRYPTION_KEY', async () => {
  const svc = createFileService({ repo: createFilesRepo(db), bus: createEventBus(), policies: createPolicies(), hasKey: () => false });
  await assert.rejects(svc.store({ kind: 'prescription', ownerType: 'patient', ownerId: owner, file: { buffer: Buffer.from('%PDF-1'), mimetype: 'application/pdf', size: 6 } }),
    (e) => e.status === 503 && /not set up/.test(e.message));
});
