// Per-account lockout: 5 wrong passwords within 15 minutes locks the account for
// 15 minutes. IP rate limits still apply on top (defence in depth).
const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60_000;

export function createLockout({ repo, bus }) {
  return {
    isLocked: (row) => !!row?.locked_until && new Date(row.locked_until) > new Date(),

    async recordFailure(type, row, { ip } = {}) {
      const fresh = row.first_failed_at && Date.now() - new Date(row.first_failed_at).getTime() < WINDOW_MS;
      const failures = fresh ? row.failed_logins + 1 : 1;
      const lockedNow = failures >= MAX_FAILURES;
      await repo.updateAccount(type, row.id, {
        failed_logins: lockedNow ? 0 : failures,
        first_failed_at: fresh ? row.first_failed_at : new Date().toISOString(),
        ...(lockedNow ? { locked_until: new Date(Date.now() + WINDOW_MS).toISOString() } : {}),
      });
      await bus.emit('auth.login_failed', { actorType: type, actorId: row.id, ip });
      if (lockedNow) await bus.emit('auth.locked', { actorType: type, actorId: row.id, ip });
      return { lockedNow };
    },

    async recordSuccess(type, row) {
      if (row.failed_logins || row.locked_until || row.first_failed_at) {
        await repo.updateAccount(type, row.id, { failed_logins: 0, first_failed_at: null, locked_until: null });
      }
    },
  };
}
