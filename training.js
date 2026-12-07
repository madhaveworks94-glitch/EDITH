// Training data: every review is saved with what the AI first made, what the user corrected,
// and the final result. The Director reads recent lessons on every turn, so EDITH improves for you.
// (The base model itself is not re-trained; this is memory + a dataset you can export for fine-tuning.)
import fs from 'node:fs';
import { TRAINING_FILE } from './config.js';
import { newId } from './db.js';

const PROPS = ['text', 'fontSize', 'fontWeight', 'color', 'fontFamily', 'align', 'x', 'y', 'w', 'h', 'rotation', 'opacity', 'fill', 'radius', 'fit'];

export function diffScenes(before = [], after = []) {
  const changes = [];
  let added = 0, removed = 0;
  const bScenes = new Map(before.map((s) => [s.id, s]));
  for (const s of after) {
    const b = bScenes.get(s.id);
    if (!b) { added++; continue; }
    if (b.duration !== s.duration) changes.push({ scene: s.name, prop: 'duration', from: b.duration, to: s.duration });
    const bEls = new Map(b.elements.map((e) => [e.id, e]));
    for (const e of s.elements) {
      const be = bEls.get(e.id);
      if (!be) { added++; continue; }
      for (const p of PROPS) if (JSON.stringify(be[p]) !== JSON.stringify(e[p])) changes.push({ scene: s.name, element: e.tag || e.type, prop: p, from: be[p], to: e[p] });
    }
    for (const be of b.elements) if (!s.elements.find((e) => e.id === be.id)) removed++;
  }
  for (const b of before) if (!after.find((s) => s.id === b.id)) removed++;
  return { changes: changes.slice(0, 60), added, removed };
}

export function saveReview(chat, review) {
  const p = chat.project;
  const edits = diffScenes(p.aiScenes || [], p.scenes);
  const rec = {
    id: newId('t_'),
    ts: new Date().toISOString(),
    rating: Math.max(1, Math.min(5, Number(review.rating) || 3)),
    comment: String(review.comment || '').slice(0, 2000),
    keep: String(review.keep || '').slice(0, 1000),
    avoid: String(review.avoid || '').slice(0, 1000),
    brief: p.brief,
    canvas: p.canvas,
    render: p.renders[p.renders.length - 1] || null,
    ai_scenes: p.aiScenes,
    final_scenes: p.scenes,
    user_corrections: edits,
    conversation: chat.messages.slice(-60).map((m) => ({ role: m.role, content: String(m.content).slice(0, 1500) })),
  };
  fs.appendFileSync(TRAINING_FILE, JSON.stringify(rec) + '\n');
  return rec;
}

function readAll() {
  try {
    return fs.readFileSync(TRAINING_FILE, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch { return []; }
}

export function stats() {
  const all = readAll();
  return { count: all.length, avgRating: all.length ? Math.round((all.reduce((a, r) => a + r.rating, 0) / all.length) * 10) / 10 : null };
}

/** Short text injected into the Director's system prompt. */
export function lessons(n = 10) {
  const recent = readAll().slice(-n);
  if (!recent.length) return '';
  return recent
    .map((r) => {
      const counts = {};
      for (const c of r.user_corrections?.changes || []) counts[c.prop] = (counts[c.prop] || 0) + 1;
      const corr = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k} x${v}`).join(', ');
      return `- ★${r.rating} ${r.brief?.goal || r.brief?.topic || 'video'} (${r.brief?.style || 'style n/a'})` +
        (r.keep ? ` | KEEP: ${r.keep}` : '') + (r.avoid ? ` | AVOID: ${r.avoid}` : '') +
        (r.comment ? ` | said: "${r.comment.slice(0, 160)}"` : '') + (corr ? ` | user had to fix: ${corr}` : '');
    })
    .join('\n');
}

export const trainingFile = () => TRAINING_FILE;
