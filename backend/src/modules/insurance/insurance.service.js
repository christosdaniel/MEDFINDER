// Health insurance cards: added by the patient, checked by MedFinder admins.
// A verified, unexpired card unlocks pharmacies' insured prices (see modules/pricing).
// Pharmacies never see the card: only the patient and admins can open its photos.
import { bad, notFound } from '../../lib/http.js';
import { todayUtc } from '../pricing/index.js';

export const INSURERS = ['NHIS', 'GLICO', 'Acacia', 'Nationwide', 'Premier', 'Other'];
const MEMBER_RE = /^[A-Za-z0-9 \-/]{3,30}$/;

/** Status as the patient sees it: a verified card past its expiry date shows as expired. */
export const effectiveStatus = (status, expires, today = todayUtc()) => (status === 'verified' && expires < today ? 'expired' : status);

export function createInsuranceService({ repo, files, bus, notify, encryptText, decryptText }) {
  const view = (c, { admin = false } = {}) => c && ({
    ...(admin ? { id: c.id, patient: { id: c.patient_id, name: `${c.first_name} ${c.last_name}`, phone: c.phone } } : {}),
    insurer: c.insurer,
    memberNumber: decryptText(c.member_no_enc),
    expiresOn: c.expires,
    status: effectiveStatus(c.status, c.expires),
    reason: c.reason ?? null,
    frontFileId: c.front_file_id,
    backFileId: c.back_file_id ?? null,
    createdAt: c.created_at,
  });
  const dropFiles = async (c) => { if (!c) return; await files.remove(c.front_file_id); if (c.back_file_id) await files.remove(c.back_file_id); };

  return {
    isInsured: async (patientId) => (patientId ? repo.isInsured(patientId, todayUtc()) : false),
    forPatient: async (patientId) => view(await repo.byPatient(patientId)) ?? null,
    statusOf: async (patientId) => { const c = await repo.byPatient(patientId); return c ? effectiveStatus(c.status, c.expires) : null; },
    statusMap: (ids) => repo.statusMap(ids),

    async add(patientId, body, front, back, { ip } = {}) {
      const insurer = String(body?.insurer || '');
      if (!INSURERS.includes(insurer)) throw bad('Choose your insurer');
      let name = insurer;
      if (insurer === 'Other') {
        name = String(body?.insurerOther || '').trim();
        if (name.length < 2 || name.length > 60) throw bad('Enter the name of your insurer');
      }
      const member = String(body?.memberNumber || '').trim();
      if (!MEMBER_RE.test(member)) throw bad('Enter the member number as it appears on the card');
      const expiresOn = String(body?.expiresOn || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(expiresOn) || Number.isNaN(Date.parse(expiresOn))) throw bad('Enter the expiry date as YYYY-MM-DD');
      if (expiresOn < todayUtc()) throw bad('That card has expired. Check the expiry date.');
      if (!front?.buffer?.length) throw bad('Add a photo of the front of the card');
      const old = await repo.byPatient(patientId);
      const f = await files.store({ kind: 'insurance_card', ownerType: 'patient', ownerId: patientId, file: front });
      const b = back?.buffer?.length ? await files.store({ kind: 'insurance_card', ownerType: 'patient', ownerId: patientId, file: back }) : null;
      await repo.upsert({ patientId, insurer: name, memberNoEnc: encryptText(member), expiresOn, frontFileId: f.id, backFileId: b?.id ?? null });
      await dropFiles(old);
      await bus.emit('insurance.added', { actorType: 'patient', actorId: patientId, target: `patient:${patientId}`, details: { insurer: name }, ip });
      return view(await repo.byPatient(patientId));
    },

    async remove(patientId, { ip } = {}) {
      const c = await repo.byPatient(patientId);
      if (!c) return;
      await repo.remove(patientId);
      await dropFiles(c);
      await bus.emit('insurance.removed', { actorType: 'patient', actorId: patientId, target: `patient:${patientId}`, ip });
    },

    list: async ({ status = 'pending' } = {}) => (await repo.list(status === 'all' ? 'all' : 'pending')).map((c) => view(c, { admin: true })),

    async decide(adminId, cardId, { decision, reason } = {}, { ip } = {}) {
      const c = await repo.byId(Number(cardId));
      if (!c) throw notFound('Card not found');
      if (decision === 'approve') {
        if (c.expires < todayUtc()) throw bad('This card has expired');
        await repo.decide(c.id, 'verified', null, adminId);
        await notify('patient', c.patient_id, 'insurance', 'Insurance card verified', "You'll now see insured prices at pharmacies that offer them.");
        await bus.emit('insurance.approved', { actorType: 'admin', actorId: adminId, target: `patient:${c.patient_id}`, ip });
      } else if (decision === 'reject') {
        const why = String(reason || '').trim();
        if (!why) throw bad('Say why the card is not accepted');
        if (why.length > 200) throw bad('Keep the reason under 200 characters');
        await repo.decide(c.id, 'rejected', why, adminId);
        await notify('patient', c.patient_id, 'insurance', 'Insurance card not accepted', why);
        await bus.emit('insurance.rejected', { actorType: 'admin', actorId: adminId, target: `patient:${c.patient_id}`, details: { reason: why }, ip });
      } else throw bad('Choose approve or reject');
      return view(await repo.byId(c.id), { admin: true });
    },
  };
}
