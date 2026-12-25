// MedFinder Health Assistant: a chat where patients ask about medicines and symptoms.
// The AI answers in plain language and uses two tools that read MedFinder's own
// database (live stock, prices, pharmacies), so it only recommends pharmacies that
// actually have the medicine.
//
// Two AI providers, chosen by which key the server has (ASSISTANT_PROVIDER forces one):
// - Claude (Anthropic): ANTHROPIC_API_KEY, model ASSISTANT_MODEL (default claude-opus-5-6)
// - Gemini (Google):    GEMINI_API_KEY, model GEMINI_MODEL (default gemini-3.5-flash).
//   Handy for testing on Google's free tier. Free-tier prompts may be used by Google to
//   improve its products, so test with made-up details, not real patients' health data.
import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';
import { db } from '../db.js';
import { distanceKm } from './http.js';
import { VISIBLE, stockLabel } from '../routes/public.js';

export const MODEL = process.env.ASSISTANT_MODEL || 'claude-opus-5-6';
// The newest preview models are often overloaded on the free tier; 3.5 Flash answered reliably in live tests.
export const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash';
// Tried in order when the main Gemini model is busy, rate-limited or not offered on this key.
// If GEMINI_FALLBACK_MODELS isn't set, the server asks Google which Flash models the key can use.
export const GEMINI_FALLBACKS = String(process.env.GEMINI_FALLBACK_MODELS || '')
  .split(',').map((m) => m.trim()).filter((m) => m && m !== GEMINI_MODEL);
const MAX_TOOL_ROUNDS = 6;

/** Which provider to use: forced by ASSISTANT_PROVIDER, else Claude if its key is set, else Gemini. */
export function provider() {
  const forced = String(process.env.ASSISTANT_PROVIDER || '').toLowerCase();
  if (forced === 'claude' || forced === 'gemini') return forced;
  if (process.env.ANTHROPIC_API_KEY) return 'claude';
  if (process.env.GEMINI_API_KEY) return 'gemini';
  return null;
}
/** True when the server has a key for the chosen provider (used to show or hide the assistant). */
export const assistantConfigured = () =>
  (provider() === 'claude' && (!!claude || !!process.env.ANTHROPIC_API_KEY)) ||
  (provider() === 'gemini' && (!!gemini || !!process.env.GEMINI_API_KEY));

let claude = null;
let gemini = null;
/** Clients are created lazily so the API starts without keys; tests swap in fakes. */
export function getClient() {
  if (!claude && process.env.ANTHROPIC_API_KEY) claude = new Anthropic();
  return claude;
}
export function setClient(c) { claude = c; }
export function getGemini() {
  // One retry and a 60 s limit per try, so the patient isn't left waiting, then move on to a backup model.
  if (!gemini && process.env.GEMINI_API_KEY) {
    gemini = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { timeout: 60_000, retryOptions: { attempts: 2, initialDelay: 1, maxDelay: 2 } } });
  }
  return gemini;
}
export function setGeminiClient(c) { gemini = c; }

// Kept identical on every request so it is served from the prompt cache.
const SYSTEM = `You are the MedFinder Health Assistant, inside the MedFinder Ghana app. Patients use MedFinder to find medicines in stock at pharmacies near them and order for pickup or delivery.

What you do:
- Explain medicines in plain language: what they are for, how they are usually taken, common side effects, important warnings and interactions.
- Help people understand symptoms and common illnesses (malaria, typhoid, colds, stomach upsets, high blood pressure, diabetes and so on): likely causes, self-care, and when to see a health worker.
- When a medicine could help, check MedFinder's stock with the tools and recommend specific pharmacies with their price, stock level and distance. Only name pharmacies, prices and stock that a tool returned; never invent them. If nothing is in stock, say so and suggest the patient turns on a restock alert on the medicine's page, or asks a pharmacist about an alternative.

Safety rules (always follow):
- You are not a doctor and cannot diagnose. Say what something might be, never what it is, and say when the patient should be examined.
- Emergencies: for chest pain, difficulty breathing, fainting or unconsciousness, seizures, heavy bleeding, signs of stroke (face drooping, arm weakness, slurred speech), severe allergic reactions, a very high fever in a baby, confusion, a stiff neck with fever, poisoning or overdose, or thoughts of self-harm, tell the patient to call 112 (Ghana's emergency number) or go to the nearest hospital now. Put this first, before anything else.
- Prescription-only medicines (antibiotics, most antimalarials for children, blood pressure, diabetes, strong painkillers, and anything the tools mark as needing a prescription): explain what they are, but say a prescription from a doctor or a pharmacist's assessment is needed, and do not give a personal dose.
- For over-the-counter medicines, you may give the usual adult dose printed on the pack, and say to follow the pack or the pharmacist. For children, pregnancy, breastfeeding, older adults, kidney or liver problems, or people on other medicines, tell them to ask a pharmacist or doctor first.
- In Ghana, fever can be malaria: advise a malaria test (many pharmacies and clinics do rapid tests) before taking antimalarials, and to seek care quickly for a child, a pregnant woman, or anyone very unwell.
- Never tell someone to stop a prescribed medicine; tell them to talk to their prescriber.
- If a question is not about health, medicines or using MedFinder, politely say you can only help with those.

Style: friendly and calm, short paragraphs or a few bullets, easy English suitable for a phone screen (usually under 150 words). Use Ghana cedis (GH₵). Ask one short follow-up question when you need more detail (age, how long, other symptoms). End advice about symptoms with a one-line reminder to see a health worker if things get worse or do not improve.`;

const TOOLS = [
  {
    name: 'search_medicine_stock',
    description: 'Search MedFinder for a medicine by name (brand or generic, e.g. "paracetamol", "Coartem", "amoxicillin") or by category (e.g. "antimalarial", "cough"). Returns matching medicines with whether a prescription is needed, and for each one the pharmacies that stock it with price in GH₵, stock level and distance from the patient, nearest first. Use this before recommending where to buy something.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Medicine name or category to search for' } },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'find_pharmacies',
    description: 'List pharmacies registered on MedFinder near the patient, optionally filtered by name or area (e.g. "Osu", "Kumasi"), and optionally only those that deliver. Returns name, address, opening hours, phone, delivery fee and distance. Use when the patient asks for a pharmacy rather than a specific medicine.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Pharmacy name or area; empty string for all nearby' },
        delivery_only: { type: 'boolean', description: 'Only pharmacies that offer home delivery' },
      },
      required: ['query', 'delivery_only'],
      additionalProperties: false,
    },
  },
];

const clean = (s) => String(s || '').replace(/[%_]/g, '').trim().slice(0, 80);
const km = (here, p) => (here && p.lat != null ? Math.round(distanceKm(here.lat, here.lng, p.lat, p.lng) * 10) / 10 : null);

/** search_medicine_stock: medicines plus the pharmacies stocking each. Also returns cards for the app. */
export async function searchMedicineStock(query, here) {
  const q = clean(query);
  if (!q) return { result: { medicines: [] }, cards: [] };
  const like = `%${q}%`;
  const meds = await db.all(
    `SELECT id, name, strength, form, category, requires_prescription FROM medicines
     WHERE name ILIKE ? OR category ILIKE ? OR (name || ' ' || strength) ILIKE ?
     ORDER BY (name ILIKE ?) DESC, name LIMIT 5`, like, like, like, `${q}%`);
  const medicines = [];
  const cards = [];
  for (const m of meds) {
    const rows = await db.all(
      `SELECT p.id, p.name, p.area, p.city, p.lat, p.lng, p.offers_delivery, p.delivery_fee, p.opening_hours,
              i.price, i.quantity, i.low_stock_threshold
       FROM inventory i JOIN pharmacies p ON p.id = i.pharmacy_id
       WHERE i.medicine_id = ? AND i.quantity > 0 AND ${VISIBLE}`, m.id);
    const pharmacies = rows
      .map((x) => ({
        pharmacyId: x.id, name: x.name, area: [x.area, x.city].filter(Boolean).join(', '),
        priceGhs: x.price, stock: stockLabel(x.quantity, x.low_stock_threshold), distanceKm: km(here, x),
        delivers: !!x.offers_delivery, deliveryFeeGhs: x.offers_delivery ? x.delivery_fee : null, openingHours: x.opening_hours,
      }))
      .sort((a, b) => (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9) || a.priceGhs - b.priceGhs)
      .slice(0, 5);
    medicines.push({
      medicineId: m.id, name: m.name, strength: m.strength, form: m.form, category: m.category,
      needsPrescription: !!m.requires_prescription, inStockAt: pharmacies,
      ...(pharmacies.length ? {} : { note: 'Not in stock at any MedFinder pharmacy right now' }),
    });
    cards.push({
      type: 'medicine', id: m.id, name: m.name, strength: m.strength, needsPrescription: !!m.requires_prescription,
      fromPrice: pharmacies.length ? Math.min(...pharmacies.map((p) => p.priceGhs)) : null, pharmacies: pharmacies.length,
    });
  }
  return { result: { medicines, patientLocationKnown: !!here }, cards };
}

/** find_pharmacies: nearby approved pharmacies. */
export async function findPharmacies(query, deliveryOnly, here) {
  const q = clean(query);
  const like = `%${q}%`;
  const rows = q
    ? await db.all(`SELECT p.* FROM pharmacies p WHERE ${VISIBLE} AND (p.name ILIKE ? OR p.area ILIKE ? OR p.city ILIKE ? OR p.address ILIKE ?)`, like, like, like, like)
    : await db.all(`SELECT p.* FROM pharmacies p WHERE ${VISIBLE}`);
  const list = rows
    .filter((p) => !deliveryOnly || p.offers_delivery)
    .map((p) => ({
      pharmacyId: p.id, name: p.name, address: [p.address, p.area, p.city].filter(Boolean).join(', '),
      phone: p.phone, openingHours: p.opening_hours, delivers: !!p.offers_delivery,
      deliveryFeeGhs: p.offers_delivery ? p.delivery_fee : null, distanceKm: km(here, p),
    }))
    .sort((a, b) => (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9))
    .slice(0, 6);
  return {
    result: { pharmacies: list, patientLocationKnown: !!here },
    cards: list.map((p) => ({ type: 'pharmacy', id: p.pharmacyId, name: p.name, address: p.address, distanceKm: p.distanceKm, delivers: p.delivers })),
  };
}

async function runTool(name, input, here) {
  if (name === 'search_medicine_stock') return searchMedicineStock(input?.query, here);
  if (name === 'find_pharmacies') return findPharmacies(input?.query, !!input?.delivery_only, here);
  return { result: { error: `Unknown tool ${name}` }, cards: [], isError: true };
}

/**
 * One chat turn. `history` is [{role:'user'|'assistant', content:string}], ending with the patient's message.
 * Returns { reply, cards } where cards are medicines/pharmacies the assistant looked up, for the app to show.
 */
export async function chat({ history, patient, here }) {
  // Context about the patient goes in the first user turn, not the system prompt, so the cache stays warm.
  const ctx = `[About the patient: first name ${patient.firstName}${patient.age ? `, age ${patient.age}` : ''}; ` +
    `location ${here ? 'known, so distances are available' : 'unknown, so no distances'}. Today is ${new Date().toISOString().slice(0, 10)}.]`;
  const turns = history.map((m, i) => ({
    role: m.role,
    content: i === 0 && m.role === 'user' ? `${ctx}\n\n${m.content}` : m.content,
  }));
  const which = provider();
  if (which === 'gemini' && getGemini()) return chatGemini(turns, here);
  if (which === 'claude' && getClient()) return chatClaude(turns, here);
  throw Object.assign(new Error('The health assistant is not set up yet.'), { notConfigured: true });
}

const REFUSED = "Sorry, I can't help with that one. For anything urgent, call 112 or go to the nearest hospital; for medicine questions, a pharmacist can help.";
const TOO_LONG = 'Sorry, that took too long to look up. Please try asking in a different way.';

/** Run one tool call and remember the cards it found. */
async function useTool(name, input, here, cards) {
  const { result, cards: found, isError } = await runTool(name, input, here);
  for (const card of found) cards.set(`${card.type}:${card.id}`, card);
  return { result, isError };
}

async function chatClaude(messages, here) {
  const c = getClient();
  const cards = new Map();
  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const response = await c.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default', // if a safety classifier declines, retry on a suitable model inside the same call
      output_config: { effort: 'medium' },
      cache_control: { type: 'ephemeral' },
      system: SYSTEM,
      tools: TOOLS,
      messages,
    });

    if (response.stop_reason === 'tool_use' && round < MAX_TOOL_ROUNDS) {
      messages.push({ role: 'assistant', content: response.content });
      const calls = response.content.filter((b) => b.type === 'tool_use');
      const results = await Promise.all(calls.map(async (call) => {
        try {
          const { result, isError } = await useTool(call.name, call.input, here, cards);
          return { type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(result), ...(isError ? { is_error: true } : {}) };
        } catch (e) {
          return { type: 'tool_result', tool_use_id: call.id, content: `Lookup failed: ${e.message}`, is_error: true };
        }
      }));
      messages.push({ role: 'user', content: results }); // all results in one message
      continue;
    }

    const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    if (response.stop_reason === 'refusal' || !text) return { reply: REFUSED, cards: [] };
    return { reply: text, cards: [...cards.values()].slice(0, 8) };
  }
  return { reply: TOO_LONG, cards: [...cards.values()].slice(0, 8) };
}

// Gemini takes the same tools as function declarations (JSON Schema, without Claude's `strict`).
const GEMINI_TOOLS = [{
  functionDeclarations: TOOLS.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.input_schema })),
}];

let discovered = null;
let lastWorking = null; // the Gemini model that answered last, tried first next time
/** Chat-capable Flash models this key can use, newest stable first (cached; retried after a failure). */
async function discoverGeminiModels(ai) {
  if (discovered) return discovered;
  try {
    const found = [];
    for await (const model of await ai.models.list({ config: { pageSize: 200 } })) {
      const id = String(model.name || '').replace(/^models\//, '');
      const chat = !model.supportedActions || model.supportedActions.includes('generateContent');
      if (chat && /flash/i.test(id) && !/tts|image|audio|live|embed|vision|exp/i.test(id)) found.push(id);
    }
    const version = (id) => Number((/gemini-(\d+(?:\.\d+)?)/.exec(id) || [])[1] || 0);
    found.sort((a, b) => (/preview/.test(a) - /preview/.test(b)) || /lite/.test(a) - /lite/.test(b) || version(b) - version(a));
    discovered = found;
    console.log(`Gemini models available for the assistant: ${found.join(', ') || 'none found'}`);
    return found;
  } catch (e) {
    console.warn('Could not list Gemini models:', e.status || '', e.message);
    return [];
  }
}

/** Busy (503), rate limit or daily quota (429), model not offered on this key (404), or a timeout. */
const geminiCanFallBack = (e) => [429, 503, 504, 404, 500].includes(e?.status) || /timeout|timed out|abort/i.test(e?.message || '');

async function chatGemini(turns, here) {
  const ai = getGemini();
  const contents = turns.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  const cards = new Map();
  const models = [...new Set([lastWorking, GEMINI_MODEL, ...GEMINI_FALLBACKS].filter(Boolean))];
  let m = 0; // once a model answers, the rest of this turn stays on it
  let listed = !!GEMINI_FALLBACKS.length; // only ask Google for its model list when no backups were configured
  // Short health answers don't need deep reasoning: low thinking keeps replies fast. Dropped for a model that rejects it.
  const noThinkingConfig = new Set();
  const generate = async () => {
    for (;;) {
      const config = { systemInstruction: SYSTEM, tools: GEMINI_TOOLS };
      if (!noThinkingConfig.has(models[m])) config.thinkingConfig = { thinkingLevel: 'LOW' };
      try {
        const response = await ai.models.generateContent({ model: models[m], contents, config });
        lastWorking = models[m];
        return response;
      } catch (e) {
        if (e?.status === 400 && /think/i.test(e.message || '') && !noThinkingConfig.has(models[m])) { noThinkingConfig.add(models[m]); continue; }
        if (geminiCanFallBack(e) && m >= models.length - 1 && !listed) {
          listed = true;
          for (const id of await discoverGeminiModels(ai)) if (!models.includes(id)) models.push(id);
        }
        if (!geminiCanFallBack(e) || m >= models.length - 1) throw e;
        console.warn(`Gemini ${models[m]} unavailable (${e.status || e.message}); trying ${models[m + 1]}`);
        m++;
      }
    }
  };
  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const response = await generate();
    const calls = response.functionCalls || [];
    if (calls.length && round < MAX_TOOL_ROUNDS) {
      // Send the model's turn back exactly as it came (it can carry signatures Gemini needs).
      const modelTurn = response.candidates?.[0]?.content || { role: 'model', parts: calls.map((fc) => ({ functionCall: fc })) };
      contents.push(modelTurn);
      const parts = await Promise.all(calls.map(async (fc) => {
        let output;
        try {
          const { result, isError } = await useTool(fc.name, fc.args || {}, here, cards);
          output = isError ? { error: result.error } : { output: result };
        } catch (e) { output = { error: `Lookup failed: ${e.message}` }; }
        return { functionResponse: { id: fc.id, name: fc.name, response: output } };
      }));
      contents.push({ role: 'user', parts }); // all results in one turn
      continue;
    }
    const text = (response.text || '').trim();
    if (!text) return { reply: REFUSED, cards: [] };
    return { reply: text, cards: [...cards.values()].slice(0, 8) };
  }
  return { reply: TOO_LONG, cards: [...cards.values()].slice(0, 8) };
}
