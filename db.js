// Tiny JSON-file database. Everything (chats, settings, keys) lives in data/db.json
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from './config.js';

const FILE = path.join(DATA_DIR, 'db.json');

const defaults = () => ({
  settings: {
    keys: [], // [{id,label,key,status,until,reason,uses}]
    chatModel: 'google/gemini-2.5-flash',
    visionModel: 'google/gemini-2.5-flash',
    audioModel: 'google/gemini-2.5-flash',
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
    return {
      ...def,
      ...d,
      settings: { ...def.settings, ...(d.settings || {}), gmail: { ...def.settings.gmail, ...(d.settings?.gmail || {}) } },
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
