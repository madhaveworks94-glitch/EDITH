// API key manager: use keys one by one. When one runs out, the next one takes over.
import { getDb, save, newId } from './db.js';

export const mask = (k) => (k.length > 12 ? k.slice(0, 7) + '…' + k.slice(-4) : '••••');
export const listKeys = () => getDb().settings.keys;

export function nextUtcMidnight() {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 1, 0);
}

function effective(k, now = Date.now()) {
  if (k.status === 'invalid') return 'invalid';
  if (k.until && k.until > now) return k.status; // 'exhausted' | 'cooldown'
  return 'ok';
}

export const PROVIDER_LABELS = { openrouter: 'OpenRouter', nvidia: 'NVIDIA', huggingface: 'Hugging Face' };

/** Guess the provider from the key text. */
export function detectProvider(key) {
  if (/^sk-or-/i.test(key)) return 'openrouter';
  if (/^nvapi-/i.test(key)) return 'nvidia';
  if (/^hf_/i.test(key)) return 'huggingface';
  return null;
}

/** First usable key (in your order). `accept` can filter keys, e.g. by provider. */
export function pickKey(exclude = new Set(), accept = () => true) {
  const now = Date.now();
  return listKeys().find((k) => !exclude.has(k.id) && effective(k, now) === 'ok' && accept(k)) || null;
}

export function publicKeys() {
  const now = Date.now();
  const current = pickKey();
  return listKeys().map((k) => ({
    id: k.id,
    label: k.label,
    provider: k.provider || 'openrouter',
    providerLabel: PROVIDER_LABELS[k.provider || 'openrouter'],
    masked: mask(k.key),
    status: effective(k, now),
    until: effective(k, now) === 'ok' || k.status === 'invalid' ? null : k.until,
    reason: k.reason || '',
    uses: k.uses || 0,
    current: current?.id === k.id,
  }));
}

export function addKey(label, key, provider) {
  key = String(key || '').trim();
  if (!key) throw new Error('Paste a key first.');
  if (listKeys().some((k) => k.key === key)) throw new Error('This key is already added.');
  provider = PROVIDER_LABELS[provider] ? provider : detectProvider(key);
  if (!provider) throw new Error('I could not tell which service this key is for. Choose NVIDIA, Hugging Face or OpenRouter in the list.');
  const k = { id: newId('k_'), label: (label || `${PROVIDER_LABELS[provider]} ${listKeys().length + 1}`).trim(), provider, key, status: 'ok', uses: 0 };
  listKeys().push(k);
  save();
  return k;
}

export function removeKey(id) {
  const s = getDb().settings;
  s.keys = s.keys.filter((k) => k.id !== id);
  save();
}

export function resetKey(id) {
  const k = listKeys().find((x) => x.id === id);
  if (k) { k.status = 'ok'; delete k.until; k.reason = ''; save(); }
}

export function markKey(id, status, until, reason) {
  const k = listKeys().find((x) => x.id === id);
  if (!k) return;
  k.status = status;
  if (until) k.until = until; else delete k.until;
  k.reason = String(reason || '').slice(0, 200);
  save();
}

export function noteUse(id) {
  const k = listKeys().find((x) => x.id === id);
  if (k) { k.uses = (k.uses || 0) + 1; save(); }
}
