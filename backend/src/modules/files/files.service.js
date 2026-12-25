// Private file storage: type checked from the bytes, photos re-encoded without EXIF
// (no location or camera data), encrypted with AES-256-GCM, every view logged.
import crypto from 'node:crypto';
import sharp from 'sharp';
import { HttpError } from '../../lib/http.js';
import { encrypt, decrypt } from '../../core/crypto.js';

export const MAX_BYTES = 8 * 1024 * 1024;

/** Detects the real type from the first bytes; the name and declared type are ignored. */
export function sniff(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf.length >= 12 && /^ftyp(heic|heix|mif1|msf1|hevc)$/.test(buf.subarray(4, 12).toString('latin1'))) return 'image/heic';
  return null;
}

export function createFileService({ repo, bus, policies, hasKey }) {
  return {
    async store({ kind, ownerType, ownerId, file }) {
      if (!hasKey()) throw new HttpError(503, 'Private file storage is not set up. Please try again later.');
      if (!file?.buffer?.length) throw new HttpError(400, 'Choose a photo or PDF to upload');
      if (file.buffer.length > MAX_BYTES) throw new HttpError(400, 'File is too large. Photos and PDFs can be up to 8 MB.');
      const type = sniff(file.buffer);
      if (!type) throw new HttpError(400, 'Please upload a JPEG, PNG, HEIC or PDF file');
      let bytes = file.buffer; let mime = type;
      if (type !== 'application/pdf') {
        try {
          // rotate() applies the camera orientation; re-encoding drops all metadata (EXIF, GPS).
          bytes = await sharp(file.buffer).rotate().jpeg({ quality: 85 }).toBuffer();
          mime = 'image/jpeg';
        } catch {
          throw new HttpError(400, 'This photo format could not be read. Please upload a JPEG, PNG or PDF.');
        }
      }
      const id = crypto.randomUUID();
      const box = encrypt(bytes);
      await repo.insert({ id, kind, ownerType, ownerId, mime, size: bytes.length, ...box });
      await bus.emit('file.uploaded', { actorType: ownerType, actorId: ownerId, target: `file:${id}`, details: { kind } });
      return { id, mime, size: bytes.length };
    },

    async open({ id, user, ip }) {
      const row = /^[0-9a-f-]{36}$/.test(String(id)) ? await repo.get(String(id)) : null;
      // "Not found" for both missing and forbidden, so ids can't be probed.
      if (!row || !(await policies.allows(user, row))) throw new HttpError(404, 'File not found');
      const buffer = decrypt({ keyId: row.key_id, iv: Buffer.from(row.iv), tag: Buffer.from(row.auth_tag), data: Buffer.from(row.ciphertext) });
      await bus.emit('file.viewed', { actorType: user.role, actorId: user.id, target: `file:${row.id}`, details: { kind: row.kind }, ip });
      return { mime: row.mime, buffer, kind: row.kind };
    },

    remove: (id) => repo.remove(id),
    removeAllFor: (ownerType, ownerId) => repo.removeAllFor(ownerType, ownerId),
  };
}
