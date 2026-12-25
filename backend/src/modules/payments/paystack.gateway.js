// Paystack (https://paystack.com/docs). Only the amount, currency, our reference, the patient's
// email and the order id are ever sent: never medicines, prescriptions or addresses.
import crypto from 'node:crypto';
import { HttpError } from '../../lib/http.js';

const BASE = 'https://api.paystack.co';
const down = () => new HttpError(502, 'The payment service is not responding. Try again in a minute.');

export function paystackGateway({ secretKey, fetch }) {
  async function call(method, path, body, { soft = false } = {}) {
    let res;
    try {
      res = await fetch(BASE + path, { method, headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    } catch { throw down(); }
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.status === false) { if (soft) return null; throw down(); }
    return json.data;
  }
  return {
    name: 'paystack',
    async initialize({ amount, email, reference, subaccount, callbackUrl, metadata }) {
      const d = await call('POST', '/transaction/initialize', { email, amount, currency: 'GHS', reference, callback_url: callbackUrl, ...(subaccount ? { subaccount, bearer: 'subaccount' } : {}), metadata });
      return { url: d.authorization_url };
    },
    async verify(reference) {
      const d = await call('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
      return { status: d.status, amount: d.amount, currency: d.currency, fees: d.fees ?? null, channel: d.channel ?? null, paidAt: d.paid_at ?? null };
    },
    async refund(reference) {
      const d = await call('POST', '/refund', { transaction: reference });
      return { status: d?.status === 'processed' ? 'processed' : d?.status === 'failed' ? 'failed' : 'pending' };
    },
    async listBanks(type) {
      const d = await call('GET', `/bank?country=ghana&type=${type === 'bank' ? 'ghipss' : 'mobile_money'}`);
      return (d || []).map((b) => ({ code: b.code, name: b.name }));
    },
    async resolveAccount({ bankCode, accountNumber }) {
      const d = await call('GET', `/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`, undefined, { soft: true });
      return { accountName: d?.account_name || null };
    },
    async createSubaccount({ businessName, bankCode, accountNumber, percentage }) {
      const d = await call('POST', '/subaccount', { business_name: businessName, settlement_bank: bankCode, account_number: accountNumber, percentage_charge: percentage });
      return { code: d.subaccount_code };
    },
    async updateSubaccount(code, { bankCode, accountNumber, percentage }) {
      const body = {};
      if (bankCode) body.settlement_bank = bankCode;
      if (accountNumber) body.account_number = accountNumber;
      if (percentage != null) body.percentage_charge = percentage;
      const d = await call('PUT', `/subaccount/${encodeURIComponent(code)}`, body);
      return { code: d?.subaccount_code || code };
    },
    checkSignature(rawBody, signature) {
      if (!signature || !rawBody) return false;
      const want = crypto.createHmac('sha512', secretKey).update(rawBody).digest('hex');
      const a = Buffer.from(want); const b = Buffer.from(String(signature));
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    },
  };
}
