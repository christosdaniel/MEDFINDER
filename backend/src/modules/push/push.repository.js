// Devices that receive notifications: one row per phone (FCM token) or browser (Web Push endpoint).
export function createPushRepo(db) {
  const cols = `id, account_type, account_id, kind, token, p256dh, auth, platform, session_id, created_at`;
  return {
    /** Register a device; the same token registered again moves to this account and session (a shared phone). */
    async add({ accountType, accountId, kind, token, p256dh = null, auth = null, platform, sessionId = null }) {
      await db.run(`INSERT INTO push_devices (account_type, account_id, kind, token, p256dh, auth, platform, session_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (token) DO UPDATE SET account_type = EXCLUDED.account_type, account_id = EXCLUDED.account_id, kind = EXCLUDED.kind,
          p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, platform = EXCLUDED.platform, session_id = EXCLUDED.session_id, last_seen_at = now()`,
      accountType, accountId, kind, token, p256dh, auth, platform, sessionId);
    },
    /** Devices that may get notifications: their session (if any) is still signed in. */
    list: (accountType, accountId) => db.all(`SELECT ${cols} FROM push_devices d WHERE account_type = ? AND account_id = ?
      AND (session_id IS NULL OR EXISTS (SELECT 1 FROM sessions s WHERE s.id = d.session_id AND s.revoked_at IS NULL AND s.expires_at > now())) ORDER BY id`, accountType, accountId),
    byToken: (token) => db.get(`SELECT ${cols} FROM push_devices WHERE token = ?`, token),
    removeToken: (token) => db.run('DELETE FROM push_devices WHERE token = ?', token),
    removeOwned: (accountType, accountId, token) => db.run('DELETE FROM push_devices WHERE account_type = ? AND account_id = ? AND token = ?', accountType, accountId, token),
    removeSession: (accountType, accountId, sessionId) => db.run('DELETE FROM push_devices WHERE account_type = ? AND account_id = ? AND session_id = ?', accountType, accountId, sessionId),
    removeAll: (accountType, accountId) => db.run('DELETE FROM push_devices WHERE account_type = ? AND account_id = ?', accountType, accountId),
    /** For the data download: what kind of device and when, never the token. */
    listPublic: async (accountType, accountId) => (await db.all(`SELECT platform, created_at FROM push_devices WHERE account_type = ? AND account_id = ? ORDER BY id`, accountType, accountId))
      .map((d) => ({ platform: d.platform, addedAt: d.created_at })),
  };
}
