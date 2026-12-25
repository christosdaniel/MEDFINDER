// Pharmacy payout accounts: where Paystack sends each pharmacy's share. The account number is
// encrypted; changing it needs the password (and the 2FA code), is audited, and emailed.
import { bad, HttpError } from '../../lib/http.js';
import { encryptText, decryptText, hasDataKey } from '../../core/crypto.js';
import { checkPassword } from '../identity/passwords.js';

const TYPES = { mobile_money: 'Mobile Money', bank: 'Bank account' };

export function createPayoutService({ repo, db, getGateway, identity, bus, getSetting }) {
  const commission = async () => Number(await getSetting('commission_percent') || 0);
  const gateway = () => {
    const g = getGateway();
    if (!g) throw new HttpError(503, 'Payments in the app are not set up yet.');
    return g;
  };
  const view = (a) => (a ? { type: a.type, bankCode: a.bank_code, bankName: a.bank_name, last4: a.last4, accountName: a.account_name, linked: !!a.subaccount_code } : null);

  return {
    view,
    account: async (pharmacyId) => view(await repo.getPayout(pharmacyId)),
    /** Paystack lists some banks several times under one code; show each once. */
    banks: async (type) => {
      const seen = new Set();
      return (await gateway().listBanks(type === 'bank' ? 'bank' : 'mobile_money')).filter((b) => !seen.has(b.code) && seen.add(b.code));
    },
    resolve: ({ bankCode, accountNumber }) => gateway().resolveAccount({ bankCode, accountNumber }),
    async subaccountFor(pharmacyId) { return (await repo.getPayout(pharmacyId))?.subaccount_code || null; },

    async save(pharmacy, input, { ip } = {}) {
      const { type, bankCode, bankName, password, code } = input || {};
      const accountNumber = String(input?.accountNumber || '').replace(/\s/g, '');
      if (!TYPES[type]) throw bad('Choose Mobile Money or Bank account');
      if (!bankCode || String(bankCode).length > 40) throw bad('Choose the network or bank');
      if (!/^\d{6,20}$/.test(accountNumber)) throw bad('Enter the account or MoMo number using digits only');
      if (!hasDataKey()) throw new HttpError(503, 'Payments in the app are not set up yet.');
      if (!(await checkPassword(password, pharmacy.password_hash))) throw bad('Password is incorrect');
      if (pharmacy.totp_enabled && !(await identity.totp.verifyCode('pharmacy', pharmacy, code))) throw bad('Incorrect code');

      const g = gateway();
      const existing = await repo.getPayout(pharmacy.id);
      const { accountName } = await g.resolveAccount({ bankCode, accountNumber });
      const percentage = await commission();
      const sub = existing?.subaccount_code
        ? await g.updateSubaccount(existing.subaccount_code, { bankCode, accountNumber, percentage })
        : await g.createSubaccount({ businessName: pharmacy.name, bankCode, accountNumber, percentage });
      const last4 = accountNumber.slice(-4);
      await repo.savePayout({ pharmacyId: pharmacy.id, type, bankCode, bankName: bankName ? String(bankName).slice(0, 80) : null,
        accountNumberEnc: encryptText(accountNumber), last4, accountName, subaccountCode: sub.code });
      await bus.emit('payout.account_changed', { actorType: 'pharmacy', actorId: pharmacy.id, target: `pharmacy:${pharmacy.id}`, details: { type, last4 }, ip });
      if (pharmacy.email) {
        const text = `Your MedFinder payout account was ${existing ? 'changed' : 'added'}: ${TYPES[type]}${bankName ? ` (${bankName})` : ''} ending ${last4}. Payments from patients now go there. If this wasn't you, change your password and contact MedFinder.`;
        await identity.email.send({ to: pharmacy.email, subject: 'Your MedFinder payout account was changed', text, html: `<p style="font-family:Arial,sans-serif">${text}</p>` }).catch(() => {});
      }
      return view(await repo.getPayout(pharmacy.id));
    },

    /** New commission for every linked pharmacy (best effort; failures are logged). */
    async applyCommission() {
      const g = getGateway(); if (!g) return;
      const percentage = await commission();
      for (const a of await repo.allPayouts()) {
        await g.updateSubaccount(a.subaccount_code, { percentage }).catch((e) => console.error('Commission update failed for pharmacy', a.pharmacy_id, e.message));
      }
    },

    /** Payments received, for the pharmacy's Payouts page (GH₵). */
    async received(pharmacyId) {
      return (await repo.forPharmacy(pharmacyId)).map((p) => {
        const amount = p.amount_pesewas / 100;
        const fee = (p.gateway_fee_pesewas ?? 0) / 100;
        const commissionAmt = Math.round(p.amount_pesewas * Number(p.commission_percent)) / 10000;
        return { orderCode: p.order_code, amount, fee, commission: commissionAmt, net: Math.round((amount - fee - commissionAmt) * 100) / 100,
          channel: p.channel, refundStatus: p.refund_status, paidAt: p.paid_at };
      });
    },
    _decrypt: decryptText,
  };
}
