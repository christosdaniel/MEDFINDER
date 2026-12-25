// Reads the medicines on a prescription photo or PDF with AI (Strategy). Only when the paid,
// no-training AI plan is on: prescription images must never reach a provider that may train on them.
import { GEMINI_MODEL } from '../../lib/assistant.js';

const PROMPT = 'This is a medical prescription from Ghana. List each medicine on it as JSON: [{"name": string, "strength": string, "quantity": number}]. Use the generic or brand name as written. Reply with JSON only.';

export function createReader({ config, getAi, db }) {
  const available = () => config.aiNoTraining === true && !!getAi();

  async function matchName(name, strength) {
    const rows = await db.all('SELECT id, name, strength FROM medicines WHERE lower(name) = lower(?) ORDER BY id', String(name || '').trim());
    if (!rows.length) return null;
    const s = String(strength || '').replace(/\s/g, '').toLowerCase();
    return rows.find((r) => String(r.strength || '').replace(/\s/g, '').toLowerCase() === s) || rows[0];
  }

  return {
    available,
    /** → [{ medicineId, name, strength, quantity }]; unknown names are left out. */
    async read(buffer, mime) {
      const ai = getAi();
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [{ role: 'user', parts: [{ inlineData: { mimeType: mime, data: buffer.toString('base64') } }, { text: PROMPT }] }],
        config: { responseMimeType: 'application/json', temperature: 0 },
      });
      let list;
      try { list = JSON.parse(String(response?.text ?? '')); } catch { return []; }
      if (!Array.isArray(list)) return [];
      const out = [];
      for (const it of list.slice(0, 30)) {
        const m = await matchName(it?.name, it?.strength);
        if (!m || out.some((o) => o.medicineId === m.id)) continue;
        const q = Math.round(Number(it?.quantity));
        out.push({ medicineId: m.id, name: m.name, strength: m.strength, quantity: Number.isFinite(q) ? Math.min(100, Math.max(1, q)) : 1 });
      }
      return out;
    },
  };
}
