// Project model: assets, scenes (frames) and elements, with strict normalisation so the AI
// (or the UI) can never save something the renderer cannot understand.
import fs from 'node:fs';
import path from 'node:path';
import { ASSETS_DIR } from './config.js';
import { newId } from './db.js';

export const CANVASES = { '16:9': { w: 1920, h: 1080 }, '9:16': { w: 1080, h: 1920 }, '1:1': { w: 1080, h: 1080 } };
export const STAGES = ['questions', 'assets', 'frames', 'build', 'export', 'review'];

export const newProject = () => ({
  stage: 'questions',
  brief: {},
  canvas: { ...CANVASES['16:9'] },
  fps: 30,
  assets: [],
  scenes: [],
  music: null, // {asset_id, src, volume}
  aiScenes: null, // snapshot of what the AI first made (used for training: what did the user correct?)
  buildApproved: false,
  animated: false,
  renders: [],
});

/* ---------------- assets ---------------- */
export function kindOf(name = '', mime = '') {
  const e = path.extname(name).toLowerCase();
  if (mime.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif'].includes(e)) return 'image';
  if (mime.startsWith('video/') || ['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v'].includes(e)) return 'video';
  if (mime.startsWith('audio/') || ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'].includes(e)) return 'audio';
  if (['.txt', '.md', '.srt', '.vtt', '.csv', '.json'].includes(e)) return 'text';
  return 'other';
}

const safeName = (n) => (String(n).replace(/[^\w.\- ]+/g, '_').replace(/\s+/g, '_').slice(0, 80) || 'file');

/** Save a file (buffer or an existing temp path) into the chat's asset folder and register it. */
export function addAsset(chat, { name, buffer, tmpPath, mime = '', source = 'upload' }) {
  const id = newId('a_');
  const dir = path.join(ASSETS_DIR, chat.id);
  fs.mkdirSync(dir, { recursive: true });
  const file = `${id}_${safeName(name)}`;
  const full = path.join(dir, file);
  if (buffer) fs.writeFileSync(full, buffer);
  else if (tmpPath) {
    try { fs.renameSync(tmpPath, full); } catch { fs.copyFileSync(tmpPath, full); fs.unlinkSync(tmpPath); }
  }
  const asset = {
    id, name, kind: kindOf(name, mime), mime, source,
    url: `/assets/${chat.id}/${encodeURIComponent(file)}`,
    path: full,
    size: fs.statSync(full).size,
    addedAt: Date.now(),
  };
  chat.project.assets.push(asset);
  return asset;
}

export const findAsset = (project, id) => project.assets.find((a) => a.id === id);
export const publicAsset = (a) => ({ id: a.id, name: a.name, kind: a.kind, url: a.url, size: a.size, source: a.source });

/* ---------------- scenes / elements ---------------- */
const num = (v, d, min = -1e5, max = 1e5) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
};
const str = (v, d = '') => (v === undefined || v === null ? d : String(v));
const pick = (v, list, d) => (list.includes(v) ? v : d);

export const ELEMENT_TYPES = ['text', 'image', 'video', 'shape', 'audio'];
export const ANIM_IN = ['none', 'fade', 'slide-up', 'slide-down', 'slide-left', 'slide-right', 'zoom-in', 'pop', 'blur-in', 'typewriter'];
export const ANIM_OUT = ['none', 'fade', 'slide-up', 'slide-down', 'slide-left', 'slide-right', 'zoom-out'];
export const ANIM_LOOP = ['none', 'float', 'pulse', 'kenburns'];
export const TRANSITIONS = ['none', 'fade', 'slide', 'wipe', 'flip'];
export const FONTS = ['Inter', 'Poppins', 'Montserrat', 'Bebas Neue', 'Playfair Display'];

function normAnim(a = {}, base = {}) {
  const m = { ...base, ...(a || {}) };
  return {
    in: pick(m.in, ANIM_IN, 'none'),
    out: pick(m.out, ANIM_OUT, 'none'),
    loop: pick(m.loop, ANIM_LOOP, 'none'),
    delay: num(m.delay, 0, 0, 120),
    duration: num(m.duration, 0.6, 0.1, 10),
  };
}

const TYPE_DEFAULTS = {
  text: { x: 160, y: 420, w: 1600, h: 240, fontSize: 96, fontWeight: 700, color: '#ffffff', fontFamily: 'Inter', align: 'center', valign: 'center', lineHeight: 1.15 },
  image: { x: 0, y: 0, w: 1920, h: 1080, fit: 'cover', radius: 0 },
  video: { x: 0, y: 0, w: 1920, h: 1080, fit: 'cover', radius: 0, muted: false, volume: 1, startFrom: 0 },
  shape: { x: 660, y: 340, w: 600, h: 400, shape: 'rect', fill: '#6d5efc', radius: 24 },
  audio: { volume: 1, x: 0, y: 0, w: 10, h: 10 },
};

export function normalizeElement(raw, project, base = null) {
  const r = { ...(base || {}), ...(raw || {}) };
  const type = pick(r.type, ELEMENT_TYPES, base?.type || 'text');
  const d = TYPE_DEFAULTS[type];
  const el = {
    id: base?.id || (raw?.id && String(raw.id)) || newId('e_'),
    type,
    tag: str(r.tag, '').replace(/^@/, '').replace(/[^\w-]/g, '').slice(0, 40),
    x: num(r.x, d.x), y: num(r.y, d.y), w: num(r.w, d.w, 1, 20000), h: num(r.h, d.h, 1, 20000),
    rotation: num(r.rotation, 0, -360, 360),
    opacity: num(r.opacity, 1, 0, 1),
    anim: normAnim(raw?.anim, base?.anim),
  };
  if (type === 'text') {
    Object.assign(el, {
      text: str(r.text, 'Your text'),
      fontSize: num(r.fontSize, d.fontSize, 8, 600),
      fontWeight: num(r.fontWeight, d.fontWeight, 100, 900),
      color: str(r.color, d.color),
      fontFamily: pick(r.fontFamily, FONTS, 'Inter'),
      align: pick(r.align, ['left', 'center', 'right'], 'center'),
      valign: pick(r.valign, ['top', 'center', 'bottom'], 'center'),
      lineHeight: num(r.lineHeight, d.lineHeight, 0.8, 3),
      letterSpacing: num(r.letterSpacing, 0, -20, 100),
      shadow: !!r.shadow,
      bg: str(r.bg, ''),
      padding: num(r.padding, 0, 0, 500),
      radius: num(r.radius, 0, 0, 500),
    });
  } else if (type === 'image' || type === 'video' || type === 'audio') {
    const aid = r.asset_id || r.assetId || base?.asset_id;
    const asset = aid ? findAsset(project, aid) : null;
    el.asset_id = asset ? asset.id : aid || '';
    el.src = asset ? asset.url : str(r.src, '');
    el.volume = num(r.volume, 1, 0, 1);
    if (type !== 'audio') {
      el.fit = pick(r.fit, ['cover', 'contain', 'fill'], d.fit);
      el.radius = num(r.radius, 0, 0, 2000);
    }
    if (type === 'video') {
      el.muted = !!r.muted;
      el.startFrom = num(r.startFrom, 0, 0, 36000);
    }
  } else if (type === 'shape') {
    Object.assign(el, {
      shape: pick(r.shape, ['rect', 'circle'], 'rect'),
      fill: str(r.fill, d.fill),
      radius: num(r.radius, d.radius, 0, 5000),
      stroke: str(r.stroke, ''),
      strokeWidth: num(r.strokeWidth, 0, 0, 200),
    });
  }
  return el;
}

function normBackground(b, base) {
  if (typeof b === 'string') {
    if (/^(https?:|\/assets\/)/.test(b)) b = { type: 'image', value: b };
    else if (b.includes('gradient')) b = { type: 'gradient', value: b };
    else b = { type: 'color', value: b };
  }
  const m = { ...(base || {}), ...(b || {}) };
  return { type: pick(m.type, ['color', 'gradient', 'image'], 'color'), value: str(m.value, '#0b0b12') };
}

export function normalizeScene(raw, project, base = null) {
  const r = { ...(base || {}), ...(raw || {}) };
  const scene = {
    id: base?.id || (raw?.id && String(raw.id)) || newId('s_'),
    name: str(r.name, 'Scene').slice(0, 60),
    duration: num(r.duration, 3, 0.5, 600),
    background: normBackground(raw?.background, base?.background),
    transition: {
      type: pick({ ...(base?.transition || {}), ...(raw?.transition || {}) }.type, TRANSITIONS, 'none'),
      duration: num({ ...(base?.transition || {}), ...(raw?.transition || {}) }.duration, 0.5, 0.1, 3),
    },
    notes: str(r.notes, '').slice(0, 500),
    elements: [],
  };
  const src = Array.isArray(raw?.elements) ? raw.elements : base?.elements || [];
  scene.elements = src.map((e) => {
    const existing = base?.elements?.find((x) => x.id === e.id);
    return normalizeElement(e, project, existing || null);
  });
  return scene;
}

export function normalizeScenes(list, project) {
  const prev = new Map((project.scenes || []).map((s) => [s.id, s]));
  return (Array.isArray(list) ? list : []).map((s) => normalizeScene(s, project, s?.id ? prev.get(s.id) : null));
}

export function normalizeMusic(m, project) {
  if (!m) return null;
  const asset = m.asset_id ? findAsset(project, m.asset_id) : null;
  const src = asset ? asset.url : m.src;
  if (!src) return null;
  return { asset_id: asset?.id || '', src, volume: num(m.volume, 0.3, 0, 1) };
}

export function setCanvas(project, aspect) {
  const c = CANVASES[aspect];
  if (c) project.canvas = { ...c };
  return project.canvas;
}

export const findScene = (project, id) => project.scenes.find((s) => s.id === id);
export function findElement(scene, idOrTag) {
  const t = String(idOrTag || '').replace(/^@/, '');
  return scene.elements.find((e) => e.id === t) || scene.elements.find((e) => e.tag && e.tag === t);
}
export function locateElement(project, idOrTag, sceneId) {
  const scenes = sceneId ? [findScene(project, sceneId)].filter(Boolean) : project.scenes;
  for (const s of scenes) {
    const e = findElement(s, idOrTag);
    if (e) return { scene: s, element: e };
  }
  return null;
}
