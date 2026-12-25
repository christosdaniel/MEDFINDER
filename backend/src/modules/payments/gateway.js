// The payment gateway (Strategy). Every gateway has the same methods, so orders and refunds
// never depend on which provider runs:
//   initialize({ amount, email, reference, subaccount, callbackUrl, metadata }) → { url }
//   verify(reference) → { status, amount, currency, fees, channel, paidAt }
//   refund(reference) → { status }
//   listBanks(type) · resolveAccount({ bankCode, accountNumber }) · createSubaccount(...) · updateSubaccount(code, ...)
//   checkSignature(rawBody, signature) → boolean
// Amounts are in pesewas.
import { paystackGateway } from './paystack.gateway.js';
import { fakeGateway } from './fake.gateway.js';

/** Paystack when a key is set; the fake outside production; otherwise none (paying in the app is off). */
export function createGateway(config, { fetch = globalThis.fetch } = {}) {
  if (config.paystack?.secretKey) return paystackGateway({ secretKey: config.paystack.secretKey, fetch });
  if (!config.isProd) return fakeGateway();
  return null;
}
