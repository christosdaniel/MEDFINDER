// The patient's health insurance card: read, add (or replace), remove.
import { api, type InsuranceCard, type UploadAsset } from './api';

export const INSURERS = ['NHIS', 'GLICO', 'Acacia', 'Nationwide', 'Premier', 'Other'] as const;

export const getCard = async () => (await api.get<{ card: InsuranceCard | null }>('/patient/insurance')).card;

export async function addCard(fields: { insurer: string; insurerOther?: string; memberNumber: string; expiresOn: string }, front: UploadAsset, back?: UploadAsset | null) {
  const extra: Record<string, string> = { insurer: fields.insurer, memberNumber: fields.memberNumber.trim(), expiresOn: fields.expiresOn.trim() };
  if (fields.insurer === 'Other') extra.insurerOther = (fields.insurerOther || '').trim();
  const r = await api.uploadFiles<{ card: InsuranceCard }>('/patient/insurance', back ? { front, back } : { front }, extra);
  return r.card;
}

export const removeCard = () => api.del('/patient/insurance');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2030-06-30" → "30 Jun 2030". */
export const fmtDay = (d: string) => { const [y, m, day] = d.split('-').map(Number); return `${day} ${MONTHS[m - 1]} ${y}`; };
