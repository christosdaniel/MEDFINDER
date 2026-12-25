// Repository: payment rows and pharmacy payout accounts.
export function createPaymentsRepo(db) {
  return {
    // ----- payout accounts -----
    getPayout: (pharmacyId) => db.get('SELECT * FROM pharmacy_payout_accounts WHERE pharmacy_id = ?', pharmacyId),
    allPayouts: () => db.all('SELECT * FROM pharmacy_payout_accounts WHERE subaccount_code IS NOT NULL'),
    savePayout: (a) => db.run(`INSERT INTO pharmacy_payout_accounts (pharmacy_id, type, bank_code, bank_name, account_number_enc, last4, account_name, subaccount_code, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, now())
      ON CONFLICT (pharmacy_id) DO UPDATE SET type = EXCLUDED.type, bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name,
        account_number_enc = EXCLUDED.account_number_enc, last4 = EXCLUDED.last4, account_name = EXCLUDED.account_name,
        subaccount_code = EXCLUDED.subaccount_code, updated_at = now()`,
      a.pharmacyId, a.type, a.bankCode, a.bankName ?? null, a.accountNumberEnc, a.last4, a.accountName ?? null, a.subaccountCode ?? null),

    // ----- payments -----
    insert: async (p) => (await db.get(`INSERT INTO payments (order_id, reference, amount_pesewas, currency, commission_percent, return_to)
      VALUES (?, ?, ?, 'GHS', ?, ?) RETURNING *`, p.orderId, p.reference, p.amount, p.commission, p.returnTo ?? null)),
    byReference: (reference) => db.get('SELECT * FROM payments WHERE reference = ?', reference),
    latestForOrder: (orderId) => db.get('SELECT * FROM payments WHERE order_id = ? ORDER BY id DESC LIMIT 1', orderId),
    successForOrder: (orderId) => db.get(`SELECT * FROM payments WHERE order_id = ? AND status = 'success' ORDER BY id DESC LIMIT 1`, orderId),
    countForOrder: async (orderId) => Number((await db.get('SELECT COUNT(*) AS n FROM payments WHERE order_id = ?', orderId)).n),
    /** Flips a payment to success once; returns the row only for the caller that flipped it. */
    markSuccess: (reference, { channel, fee, paidAt }) => db.get(`UPDATE payments SET status = 'success', channel = ?, gateway_fee_pesewas = ?, paid_at = COALESCE(?::timestamptz, now()), updated_at = now()
      WHERE reference = ? AND status <> 'success' RETURNING *`, channel ?? null, fee ?? null, paidAt ?? null, reference),
    setStatus: (reference, status) => db.run(`UPDATE payments SET status = ?, updated_at = now() WHERE reference = ? AND status <> 'success'`, status, reference),
    /** Claims the refund once (null → pending); returns the row only for the caller that claimed it. */
    claimRefund: (id) => db.get(`UPDATE payments SET refund_status = 'pending', updated_at = now() WHERE id = ? AND refund_status IS NULL RETURNING *`, id),
    setRefund: (id, status) => db.run('UPDATE payments SET refund_status = ?, updated_at = now() WHERE id = ?', status, id),
    forPharmacy: (pharmacyId) => db.all(`SELECT p.*, o.code AS order_code FROM payments p JOIN orders o ON o.id = p.order_id
      WHERE o.pharmacy_id = ? AND p.status = 'success' ORDER BY p.id DESC LIMIT 200`, pharmacyId),
    all: (status) => db.all(`SELECT p.*, o.code AS order_code, ph.name AS pharmacy_name FROM payments p JOIN orders o ON o.id = p.order_id JOIN pharmacies ph ON ph.id = o.pharmacy_id
      WHERE p.status <> 'initialized' ${status === 'refund_failed' ? `AND p.refund_status = 'failed'` : ''} ORDER BY p.id DESC LIMIT 300`),
  };
}
