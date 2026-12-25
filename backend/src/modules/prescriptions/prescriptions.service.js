// Saved prescriptions: upload (encrypted via the files module), list, delete.
import { HttpError, bad, notFound } from '../../lib/http.js';

export const MAX_SAVED = 20;
const toRx = (r) => ({ id: r.id, fileId: r.fileId, mime: r.mime, label: r.label, createdAt: r.createdAt });

export function createPrescriptionService({ repo, files, bus }) {
  return {
    async create(patientId, file, label) {
      if ((await repo.count(patientId)) >= MAX_SAVED) throw bad(`You can keep up to ${MAX_SAVED} prescriptions. Delete an old one first.`);
      const text = label == null ? null : String(label).trim().slice(0, 60) || null;
      const stored = await files.store({ kind: 'prescription', ownerType: 'patient', ownerId: patientId, file });
      const row = await repo.insert({ patientId, fileId: stored.id, mime: stored.mime, label: text });
      await bus.emit('prescription.uploaded', { actorType: 'patient', actorId: patientId, target: `prescription:${row.id}` });
      return toRx(row);
    },
    list: async (patientId) => (await repo.list(patientId)).map(toRx),
    get: (patientId, id) => repo.get(patientId, id),
    async remove(patientId, id) {
      const row = await repo.get(patientId, id);
      if (!row) throw notFound('Prescription not found');
      if (await repo.activeOrderCount(row.id)) throw new HttpError(400, 'This prescription is attached to an active order. You can delete it once the order is finished.');
      await files.remove(row.file_id);
      await repo.markDeleted(row.id);
    },
    async removeAllFor(patientId) {
      await repo.markAllDeleted(patientId); // files are removed with the account's other private files
    },
  };
}
