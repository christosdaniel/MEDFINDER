// insurance_cards: one row per patient. The member number is stored encrypted.
export function createInsuranceRepo(db) {
  const SELECT = `SELECT c.*, to_char(c.expires_on, 'YYYY-MM-DD') AS expires, p.first_name, p.last_name, p.phone
    FROM insurance_cards c JOIN patients p ON p.id = c.patient_id`;
  return {
    byPatient: (pid) => db.get(`${SELECT} WHERE c.patient_id = ?`, pid),
    byId: (id) => db.get(`${SELECT} WHERE c.id = ?`, id),
    list: (status) => db.all(`${SELECT} ${status === 'pending' ? `WHERE c.status = 'pending'` : ''} ORDER BY ${status === 'pending' ? 'c.created_at, c.id' : 'c.created_at DESC, c.id DESC'} LIMIT 300`),
    upsert: (c) => db.run(`INSERT INTO insurance_cards (patient_id, insurer, member_no_enc, expires_on, front_file_id, back_file_id, status)
      VALUES (?, ?, ?, ?, ?, ?, 'pending')
      ON CONFLICT (patient_id) DO UPDATE SET insurer = EXCLUDED.insurer, member_no_enc = EXCLUDED.member_no_enc, expires_on = EXCLUDED.expires_on,
        front_file_id = EXCLUDED.front_file_id, back_file_id = EXCLUDED.back_file_id, status = 'pending', reason = NULL, decided_by = NULL, decided_at = NULL, created_at = now()`,
      c.patientId, c.insurer, c.memberNoEnc, c.expiresOn, c.frontFileId, c.backFileId),
    decide: (id, status, reason, adminId) => db.run('UPDATE insurance_cards SET status = ?, reason = ?, decided_by = ?, decided_at = now() WHERE id = ?', status, reason, adminId, id),
    remove: (pid) => db.run('DELETE FROM insurance_cards WHERE patient_id = ?', pid),
    isInsured: async (pid, today) => !!(await db.get(`SELECT 1 FROM insurance_cards WHERE patient_id = ? AND status = 'verified' AND expires_on >= ?::date`, pid, today)),
    statusMap: async (ids) => {
      if (!ids.length) return new Map();
      const rows = await db.all(`SELECT patient_id, status, to_char(expires_on, 'YYYY-MM-DD') AS expires FROM insurance_cards WHERE patient_id = ANY(?::int[])`, ids);
      return new Map(rows.map((r) => [r.patient_id, r]));
    },
  };
}
