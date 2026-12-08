// Multi-provider client (OpenRouter, NVIDIA, Hugging Face) with automatic key rotation.
// The whole conversation is re-sent on every request, so when a key runs out the next
// key (even from another provider) receives the FULL context plus a handoff note and continues exactly where the last one stopped.
import { getDb } from './db.js';
import { listKeys, pickKey, markKey, noteUse, nextUtcMidnight, PROVIDER_LABELS } from './keys.js';

export class NoKeysError extends Error {}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const PROVIDERS = {
  openrouter: { url: 'https://openrouter.ai/api/v1', headers: { 'HTTP-Referer': 'http://localhost:3000', 'X-Title': 'EDITH' } },
  nvidia: { url: 'https://integrate.api.nvidia.com/v1', headers: {} },
  huggingface: { url: 'https://router.huggingface.co/v1', headers: {} },
};
const provOf = (k) => k.provider || 'openrouter';
export const modelFor = (provider, role) => getDb().settings.models?.[provider]?.[role] || '';

/** Decide what to do after a failed request: 'rotate' (key marked, try next key), 'retry', or throw. */
function onFailure(key, status, text, attempt) {
  const bad = (st, until, why) => { markKey(key.id, st, until, why); return 'rotate'; };
  if (status === 401) return bad('invalid', null, 'Key rejected (401). Check it was copied fully.');
  if (status === 402) return bad('exhausted', Date.now() + 24 * 3600e3, 'Out of credits (402).');
  if (status === 403) {
    if (/limit|credit|quota|exceed/i.test(text)) return bad('exhausted', Date.now() + 24 * 3600e3, 'Key limit reached (403).');
    if (provOf(key) !== 'openrouter' || !/moderation|flagged/i.test(text)) return bad('invalid', null, 'Key not allowed (403). Check the key and your account.');
  }
  if (status === 429) {
    if (/per.?day|daily|monthly|credits/i.test(text)) return bad('exhausted', /monthly|credits/i.test(text) ? Date.now() + 24 * 3600e3 : nextUtcMidnight(), 'Limit reached (429).');
    return bad('cooldown', Date.now() + 90e3, 'Rate limited (429), resting 90s.');
  }
  if ((status >= 500 || status === 408) && attempt === 0) return 'retry';
  throw new Error(`${PROVIDER_LABELS[provOf(key)]} error (${status}): ${text}`.slice(0, 400));
}

export async function chatCompletion({ messages, tools, role = 'chat', providers, temperature = 0.4, maxTokens, onRotate }) {
  const accept = (k) => (!providers || providers.includes(provOf(k))) && !!modelFor(provOf(k), role);
  const tried = new Set();
  let previous = null;
  let useChoice = true; // some models reject tool_choice:"auto"; we retry once without it

  for (;;) {
    const key = pickKey(tried, accept);
    if (!key) {
      if (!listKeys().length) throw new NoKeysError('No API key yet. Open Settings and add a key.');
      if (!listKeys().some(accept)) throw new Error(`No model is set for "${role}" for your keys. Open Settings → Models and fill it in.`);
      throw new NoKeysError('All your API keys are used up or cooling down. Add a new key in Settings, then send your message again. Everything so far is saved.');
    }
    if (previous) onRotate?.(previous, key);
    const prov = provOf(key);
    const model = modelFor(prov, role);

    for (let attempt = 0; attempt < 2; attempt++) {
      let res, data;
      try {
        res = await fetch(`${PROVIDERS[prov].url}/chat/completions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${key.key}`, 'Content-Type': 'application/json', ...PROVIDERS[prov].headers },
          body: JSON.stringify({
            model, messages, temperature,
            ...(maxTokens ? { max_tokens: maxTokens } : {}),
            ...(tools?.length ? { tools, ...(useChoice ? { tool_choice: 'auto' } : {}) } : {}),
          }),
        });
        data = await res.json().catch(() => ({}));
      } catch (e) {
        if (attempt === 0) { await sleep(1500); continue; }
        throw new Error(`Network error talking to ${PROVIDER_LABELS[prov]}: ${e.message}`);
      }

      const err = data?.error;
      if (res.ok && !err && data?.choices?.length) {
        noteUse(key.id);
        return { message: data.choices[0].message, usage: data.usage, key };
      }
      const status = Number(err?.code) || res.status;
      const errText = typeof err === 'string' ? err : err?.message || data?.message || data?.detail || '';
      const text = `${errText} ${err?.metadata ? JSON.stringify(err.metadata) : ''}`.trim() || `HTTP ${res.status}`;
      if (status === 400 && tools?.length && /tool/i.test(text)) {
        if (useChoice) { useChoice = false; attempt--; continue; }
        throw new Error(`The model "${model}" cannot use tools, and the Director needs that. Open Settings → ${PROVIDER_LABELS[prov]} models and pick another Director model. (${text.slice(0, 120)})`);
      }
      const action = onFailure(key, status, text, attempt);
      if (action === 'retry') { await sleep(1500); continue; }
      tried.add(key.id); previous = key; break; // rotate to the next key
    }
  }
}

/** Handy single-shot helper. `content` can be a string or an array of content parts (text / image_url / input_audio). */
export async function ask({ role = 'chat', providers, system, content, onRotate }) {
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content });
  const { message } = await chatCompletion({ messages, role, providers, temperature: 0.2, onRotate });
  return typeof message.content === 'string' ? message.content : JSON.stringify(message.content);
}

/** Speech-to-text with Whisper on Hugging Face (transcript only). Rotates across your Hugging Face keys. */
export async function transcribeHF(buffer, contentType = 'audio/mpeg') {
  const model = modelFor('huggingface', 'audio');
  const accept = (k) => provOf(k) === 'huggingface';
  if (!model || !listKeys().some(accept)) throw new Error('No Hugging Face key / speech model set.');
  const tried = new Set();
  for (;;) {
    const key = pickKey(tried, accept);
    if (!key) throw new NoKeysError('All Hugging Face keys are used up or cooling down.');
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(`https://router.huggingface.co/hf-inference/models/${model}`, {
        method: 'POST', headers: { Authorization: `Bearer ${key.key}`, 'Content-Type': contentType }, body: buffer,
      }).catch((e) => ({ ok: false, status: 0, json: async () => ({ error: e.message }) }));
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data?.text === 'string') { noteUse(key.id); return data.text; }
      const text = typeof data?.error === 'string' ? data.error : data?.error?.message || `HTTP ${res.status}`;
      // 503 = model is loading on Hugging Face; wait and retry once
      if (res.status === 503 && attempt === 0) { await sleep(8000); continue; }
      const action = onFailure(key, res.status, text, attempt);
      if (action === 'retry') { await sleep(1500); continue; }
      tried.add(key.id); break;
    }
  }
}
