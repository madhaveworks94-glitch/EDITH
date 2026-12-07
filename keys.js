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

export function pickKey(exclude = new Set()) {
  const now = Date.now();
  return listKeys().find((k) => !exclude.has(k.id) && effective(k, now) === 'ok') || null;
}

export function publicKeys() {
  const now = Date.now();
  const current = pickKey();
  return listKeys().map((k) => ({
    id: k.id,
    label: k.label,
    masked: mask(k.key),
    status: effective(k, now),
    until: effective(k, now) === 'ok' || k.status === 'invalid' ? null : k.until,
    reason: k.reason || '',
    uses: k.uses || 0,
    current: current?.id === k.id,
  }));
}

export function addKey(label, key) {
  key = String(key || '').trim();
  if (!key) throw new Error('Paste a key first.');
  if (listKeys().some((k) => k.key === key)) throw new Error('This key is already added.');
  const k = { id: newId('k_'), label: (label || `Key ${listKeys().length + 1}`).trim(), key, status: 'ok', uses: 0 };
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
