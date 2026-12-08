// Tiny JSON-file database. Everything (chats, settings, keys) lives in data/db.json
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from './config.js';

const FILE = path.join(DATA_DIR, 'db.json');

const defaults = () => ({
  settings: {
    keys: [], // [{id,label,key,status,until,reason,uses}]
    // models per provider. chat = Director (must support tools), vision = sees frames, audio = hears audio
    models: {
      openrouter: { chat: 'google/gemini-2.5-flash', vision: 'google/gemini-2.5-flash', audio: 'google/gemini-2.5-flash' },
      nvidia: { chat: 'meta/llama-3.3-70b-instruct', vision: 'meta/llama-3.2-90b-vision-instruct', audio: '' },
      huggingface: { chat: 'openai/gpt-oss-120b', vision: 'Qwen/Qwen2.5-VL-72B-Instruct', audio: 'openai/whisper-large-v3' },
    },
    gmail: { address: '', appPassword: '' },
    instructions: '',
  },
  chats: [],
  accounts: [], // accounts the agent created on websites
});

function load() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const def = defaults();
    const ds = d.settings || {};
    const models = {};
    for (const p of Object.keys(def.settings.models)) models[p] = { ...def.settings.models[p], ...(ds.models?.[p] || {}) };
    // migrate older single-provider settings
    if (!ds.models && ds.chatModel) models.openrouter = { chat: ds.chatModel, vision: ds.visionModel || ds.chatModel, audio: ds.audioModel || ds.chatModel };
    const keys = (ds.keys || []).map((k) => ({ provider: 'openrouter', ...k }));
    return {
      ...def,
      ...d,
      settings: { ...def.settings, ...ds, keys, models, gmail: { ...def.settings.gmail, ...(ds.gmail || {}) } },
    };
  } catch {
    return defaults();
  }
}

const db = load();
let timer = null;

export const getDb = () => db;
export const newId = (prefix = '') => prefix + crypto.randomBytes(5).toString('hex');

export function saveNow() {
  clearTimeout(timer);
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(db, null, 2));
  fs.renameSync(FILE + '.tmp', FILE);
}
export function save() {
  clearTimeout(timer);
  timer = setTimeout(saveNow, 250);
}

process.on('exit', () => { try { saveNow(); } catch {} });
process.on('SIGINT', () => { try { saveNow(); } catch {} process.exit(0); });
