import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PORT = Number(process.env.PORT || 3000);
export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
export const ASSETS_DIR = path.join(DATA_DIR, 'assets');
export const RENDERS_DIR = path.join(DATA_DIR, 'renders');
export const BROWSER_PROFILE = path.join(DATA_DIR, 'browser-profile');
export const TRAINING_FILE = path.join(DATA_DIR, 'training.jsonl');
export const BROWSER_HEADLESS = process.env.BROWSER_HEADLESS === 'true';
export const BASE_URL = `http://localhost:${PORT}`;
export const OPENROUTER_URL = 'https://openrouter.ai/api/v1';

for (const d of [DATA_DIR, ASSETS_DIR, RENDERS_DIR]) fs.mkdirSync(d, { recursive: true });
