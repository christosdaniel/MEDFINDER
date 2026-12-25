// Paying in the app: Paystack's own page opens (MedFinder never sees card details or MoMo PINs),
// then our server checks the payment with Paystack before the order counts as paid.
import { Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import { api, type Order } from './api';

export type PayOptions = { online: boolean; cash: boolean; cashText: string };

/** Where Paystack sends the patient back: the order page in this app. */
function returnUrl(id: number) {
  if (Platform.OS === 'web') {
    const path = window.location.pathname.replace(/\/(checkout|order\/[^/]+)\/?$/, '') + `/order/${id}`;
    return window.location.origin + path.replace(/\/{2,}/g, '/');
  }
  return Linking.createURL(`/order/${id}`);
}

/**
 * Opens the payment page for an order and returns the order as the server sees it afterwards.
 * On the web the whole page goes to Paystack and comes back to the order page, so this never returns there.
 */
export async function payOrder(id: number): Promise<Order> {
  const returnTo = returnUrl(id);
  const { url } = await api.post(`/patient/orders/${id}/pay`, { returnTo });
  if (Platform.OS === 'web') {
    window.location.assign(url);
    return new Promise<Order>(() => {});
  }
  await WebBrowser.openAuthSessionAsync(url, returnTo);
  return (await api.post(`/patient/orders/${id}/pay/verify`)).order;
}

/** Ask the server to check the latest payment again (e.g. after coming back from Paystack). */
export async function verifyPayment(id: number): Promise<Order> {
  return (await api.post(`/patient/orders/${id}/pay/verify`)).order;
}

export const PAID_BY: Record<string, string> = { mobile_money: 'Mobile Money', card: 'card', bank: 'bank', ussd: 'USSD' };
export const REFUND_TEXT: Record<string, string> = {
  pending: 'Refund started. It can take a few days to reach your MoMo or card.',
  refunded: 'Refunded to your MoMo or card.',
  failed: 'Refund in progress. MedFinder will make sure it reaches you.',
};
