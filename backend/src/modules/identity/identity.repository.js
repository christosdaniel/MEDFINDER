// Identity data access (Repository pattern): every SQL statement for accounts,
// verification codes, sessions and 2FA challenges lives here.
export const TABLE = { patient: 'patients', pharmacy: 'pharmacies', admin: 'admins' };
const table = (type) => { const t = TABLE[type]; if (!t) throw new Error(`Unknown account type ${type}`); return t; };
const SECURITY_FIELDS = new Set(['failed_logins', 'first_failed_at', 'locked_until', 'totp_secret_enc', 'totp_enabled', 'totp_last_step', 'backup_codes', 'password_weak', 'email_verified', 'password_hash', 'consent_version', 'consented_at', 'last_login_at', 'phone_verified', 'email']);

export function createIdentityRepo(db) {
  return {
    getAccount: (type, id) => db.get(`SELECT * FROM ${table(type)} WHERE id = ?`, id),
    findByEmail: (type, email) => db.get(`SELECT * FROM ${table(type)} WHERE lower(email) = lower(?) ORDER BY id LIMIT 1`, email),
    findPatientByPhone: (phone) => db.get('SELECT * FROM patients WHERE phone = ?', phone),
    /** Update security-related columns only (whitelisted). Values may be SQL fragments via { sql }. */
    async updateAccount(type, id, fields) {
      const keys = Object.keys(fields);
      for (const k of keys) if (!SECURITY_FIELDS.has(k)) throw new Error(`Field ${k} is not an identity field`);
      if (!keys.length) return;
      const sets = keys.map((k) => (fields[k]?.sql ? `${k} = ${fields[k].sql}` : `${k} = ?`));
      const values = keys.filter((k) => !fields[k]?.sql).map((k) => fields[k]);
      await db.run(`UPDATE ${table(type)} SET ${sets.join(', ')} WHERE id = ?`, ...values, id);
    },

    // Verification codes
    countRecentCodes: async (destination) => Number((await db.get(`SELECT COUNT(*) AS n FROM verification_codes WHERE destination = ? AND created_at > now() - interval '1 hour'`, destination)).n),
    cancelCodes: (destination, purpose) => db.run('UPDATE verification_codes SET used = 1 WHERE destination = ? AND purpose = ? AND used = 0', destination, purpose),
    insertCode: (c) => db.run(`INSERT INTO verification_codes (account_type, account_id, channel, destination, purpose, code_hash, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, now() + interval '10 minutes')`, c.accountType, c.accountId ?? null, c.channel, c.destination, c.purpose, c.codeHash),
    latestCode: (destination, purpose) => db.get(`SELECT * FROM verification_codes WHERE destination = ? AND purpose = ? AND used = 0 AND expires_at > now() ORDER BY id DESC LIMIT 1`, destination, purpose),
    bumpCodeAttempts: (id) => db.run('UPDATE verification_codes SET attempts = attempts + 1 WHERE id = ?', id),
    useCode: (id) => db.run('UPDATE verification_codes SET used = 1 WHERE id = ?', id),

    // Sessions
    insertSession: (s) => db.run(`INSERT INTO sessions (id, account_type, account_id, device, ip, expires_at) VALUES (?, ?, ?, ?, ?, now() + (? || ' seconds')::interval)`,
      s.id, s.accountType, s.accountId, s.device ?? null, s.ip ?? null, String(s.lifetimeSeconds)),
    getSession: (id) => db.get(`SELECT *, (last_seen_at < now() - interval '5 minutes') AS stale, (expires_at < now()) AS expired FROM sessions WHERE id = ?`, id),
    touchSession: (id, lifetimeSeconds) => db.run(`UPDATE sessions SET last_seen_at = now(), expires_at = now() + (? || ' seconds')::interval WHERE id = ?`, String(lifetimeSeconds), id),
    listSessions: (type, id) => db.all(`SELECT id, device, ip, created_at, last_seen_at FROM sessions WHERE account_type = ? AND account_id = ? AND revoked_at IS NULL AND expires_at > now() ORDER BY last_seen_at DESC`, type, id),
    revokeSession: (type, accountId, sid) => db.run('UPDATE sessions SET revoked_at = now() WHERE account_type = ? AND account_id = ? AND id = ? AND revoked_at IS NULL', type, accountId, sid),
    revokeSessions: (type, accountId, except) => db.run('UPDATE sessions SET revoked_at = now() WHERE account_type = ? AND account_id = ? AND revoked_at IS NULL AND id <> ?', type, accountId, except ?? ''),

    // 2FA login challenges
    insertChallenge: (c) => db.run(`INSERT INTO login_challenges (id, account_type, account_id, device, ip, expires_at) VALUES (?, ?, ?, ?, ?, now() + interval '5 minutes')`,
      c.id, c.accountType, c.accountId, c.device ?? null, c.ip ?? null),
    getChallenge: (id) => db.get(`SELECT *, (expires_at < now()) AS expired FROM login_challenges WHERE id = ?`, id),
    bumpChallenge: (id) => db.run('UPDATE login_challenges SET attempts = attempts + 1 WHERE id = ?', id),
    useChallenge: (id) => db.run('UPDATE login_challenges SET used = 1 WHERE id = ?', id),
  };
}
