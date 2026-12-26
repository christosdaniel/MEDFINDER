// Patients' and pharmacies' privacy rights: a copy of their data, consent, full deletion.
import { bad } from '../../lib/http.js';
import { POLICY_VERSION } from './policy-version.js';

const TABLE = { patient: 'patients', pharmacy: 'pharmacies' };

export function createPrivacyService({ db, sessions, files, bus, loadOrders, serializeOrder, deleteImage, prescriptions, insurance, pushDevices }) {
  return {
    consentNeeded: (row) => (row.consent_version ?? null) !== POLICY_VERSION,

    async accept(type, id, version) {
      if (version !== POLICY_VERSION) throw bad('Please reload to see the latest Privacy Policy and Terms');
      await db.run(`UPDATE ${TABLE[type]} SET consent_version = ?, consented_at = now() WHERE id = ?`, POLICY_VERSION, id);
    },

    async exportPatient(id, { ip } = {}) {
      const p = await db.get('SELECT * FROM patients WHERE id = ?', id);
      const orderIds = (await db.all('SELECT id FROM orders WHERE patient_id = ? ORDER BY id DESC', id)).map((o) => o.id);
      const out = {
        exportedAt: new Date().toISOString(),
        profile: { firstName: p.first_name, lastName: p.last_name, phone: p.phone, email: p.email, age: p.age, address: p.address,
          emailVerified: !!p.email_verified, twoFactor: !!p.totp_enabled, createdAt: p.created_at, consentVersion: p.consent_version, consentedAt: p.consented_at },
        addresses: await db.all('SELECT label, address, lat, lng, created_at AS "createdAt" FROM patient_addresses WHERE patient_id = ? ORDER BY id', id),
        orders: (await loadOrders(orderIds)).map((o) => serializeOrder(o, { forPatient: true })),
        favorites: await db.all('SELECT ph.name AS pharmacy, f.created_at AS "createdAt" FROM favorites f JOIN pharmacies ph ON ph.id = f.pharmacy_id WHERE f.patient_id = ?', id),
        restockAlerts: await db.all('SELECT m.name AS medicine, r.created_at AS "createdAt", r.notified_at AS "notifiedAt" FROM restock_alerts r JOIN medicines m ON m.id = r.medicine_id WHERE r.patient_id = ?', id),
        prescriptions: (await prescriptions.list(id)).map(({ label, mime, createdAt }) => ({ label, type: mime === 'application/pdf' ? 'PDF' : 'Photo', createdAt })),
        // Payments made in the app: never card details or account numbers (Paystack holds those).
        payments: (await db.all(`SELECT o.code, p.amount_pesewas, p.channel, p.status, p.refund_status, p.paid_at FROM payments p JOIN orders o ON o.id = p.order_id
          WHERE o.patient_id = ? AND p.status = 'success' ORDER BY p.id DESC`, id)).map((r) => ({ orderCode: r.code, amount: r.amount_pesewas / 100,
          method: r.channel === 'card' ? 'Card' : 'Mobile Money', status: 'Paid', refundStatus: r.refund_status, paidAt: r.paid_at })),
        // Card details without the photos (they can be viewed in the app).
        insurance: await (async () => { const c = await insurance.forPatient(id); return c && { insurer: c.insurer, memberNumber: c.memberNumber, expiresOn: c.expiresOn, status: c.status, addedAt: c.createdAt }; })(),
        recentSearches: await db.all('SELECT query, created_at AS "createdAt" FROM recent_searches WHERE patient_id = ? ORDER BY id DESC', id),
        devices: await pushDevices.listPublic('patient', id),
        sessions: (await sessions.list('patient', id)).map(({ device, createdAt, lastSeenAt }) => ({ device, createdAt, lastSeenAt })),
      };
      await bus.emit('account.data_exported', { actorType: 'patient', actorId: id, ip });
      return out;
    },

    /** Removes personal data; order records stay (pharmacies need them) but point to "Deleted User". */
    async deletePatient(p, { ip } = {}) {
      await files.removeAllFor('patient', p.id);
      await prescriptions.removeAllFor(p.id);
      await insurance.remove(p.id, { ip });
      await sessions.revokeAll('patient', p.id);
      await pushDevices.removeAll('patient', p.id);
      await deleteImage(p.avatar_image_id);
      for (const t of ['patient_addresses', 'favorites', 'restock_alerts', 'recent_searches']) await db.run(`DELETE FROM ${t} WHERE patient_id = ?`, p.id);
      await db.run(`DELETE FROM verification_codes WHERE account_type = 'patient' AND account_id = ?`, p.id);
      await db.run(`DELETE FROM notifications WHERE recipient_type = 'patient' AND recipient_id = ?`, p.id);
      // The people they ordered for: their name and phone go with the account.
      await db.run('UPDATE orders SET recipient_name = NULL, recipient_phone = NULL WHERE patient_id = ?', p.id);
      await db.run(`UPDATE patients SET avatar_image_id = NULL, first_name = 'Deleted', last_name = 'User', phone = ?, email = NULL, age = NULL, address = NULL,
          lat = NULL, lng = NULL, push_token = NULL, status = 'suspended', password_hash = '', totp_secret_enc = NULL, totp_enabled = 0, backup_codes = NULL WHERE id = ?`,
        `deleted-${p.id}-${Date.now()}`, p.id);
      await bus.emit('account.deleted', { actorType: 'patient', actorId: p.id, ip });
    },
  };
}
