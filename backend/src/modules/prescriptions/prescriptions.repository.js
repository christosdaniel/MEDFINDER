// Repository: prescription records (the encrypted file is in private_files).
const COLS = `id, file_id AS "fileId", mime, label, created_at AS "createdAt"`;

export function createPrescriptionsRepo(db) {
  return {
    insert: (r) => db.get(`INSERT INTO prescriptions (patient_id, file_id, mime, label) VALUES (?, ?, ?, ?) RETURNING ${COLS}`, r.patientId, r.fileId, r.mime, r.label ?? null),
    list: (patientId) => db.all(`SELECT ${COLS} FROM prescriptions WHERE patient_id = ? AND deleted_at IS NULL ORDER BY id DESC`, patientId),
    count: async (patientId) => Number((await db.get('SELECT COUNT(*) AS n FROM prescriptions WHERE patient_id = ? AND deleted_at IS NULL', patientId)).n),
    get: (patientId, id) => db.get(`SELECT * FROM prescriptions WHERE id = ? AND patient_id = ? AND deleted_at IS NULL`, Number(id) || 0, patientId),
    markDeleted: (id) => db.run('UPDATE prescriptions SET deleted_at = now() WHERE id = ?', id),
    markAllDeleted: (patientId) => db.run('UPDATE prescriptions SET deleted_at = now() WHERE patient_id = ? AND deleted_at IS NULL', patientId),
    activeOrderCount: async (id) => Number((await db.get(`SELECT COUNT(*) AS n FROM orders WHERE prescription_id = ? AND status IN ('pending','accepted','preparing','ready','out_for_delivery')`, id)).n),
    pharmacyCanSee: async (fileId, pharmacyId) => !!(await db.get(`SELECT 1 FROM orders o JOIN prescriptions p ON p.id = o.prescription_id WHERE p.file_id = ? AND o.pharmacy_id = ? LIMIT 1`, fileId, pharmacyId)),
  };
}
