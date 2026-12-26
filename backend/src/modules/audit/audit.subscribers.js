// The audit log listens to security events (Observer pattern). Payloads carry who,
// what and from where; never codes, passwords, secrets or file contents.
const AUDITED = [
  'push.device_added', 'push.device_removed',
  'insurance.added', 'insurance.removed', 'insurance.approved', 'insurance.rejected',
  'account.registered', 'account.email_verified', 'account.password_changed', 'account.deleted', 'account.data_exported',
  'auth.login', 'auth.login_failed', 'auth.locked', 'auth.code_sent',
  'auth.2fa_enabled', 'auth.2fa_disabled', 'auth.session_revoked',
  'file.uploaded', 'file.viewed', 'admin.reset_2fa',
  'prescription.uploaded', 'prescription.checked', 'prescription.approved_without', 'prescription.rejected',
  'payout.account_changed', 'payment.confirmed', 'payment.mismatch', 'payment.refund_started', 'payment.refund_failed',
];
const SECRET_KEYS = /code|password|secret|token|otp/i;
const scrub = (details) => (details ? Object.fromEntries(Object.entries(details).filter(([k]) => !SECRET_KEYS.test(k) || k === 'channel')) : null);

let registered = false;
export function registerAuditSubscribers(bus, repo) {
  if (registered) return;
  registered = true;
  for (const action of AUDITED) {
    bus.on(action, (e) => repo.insert({ action, actorType: e.actorType, actorId: e.actorId, target: e.target, details: scrub(e.details), ip: e.ip }));
  }
}
