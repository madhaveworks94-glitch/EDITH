// EDITH server: API + static UI. Start with: npm start
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { PORT, ROOT, ASSETS_DIR, RENDERS_DIR } from './config.js';
import { getDb, newId, save } from './db.js';
import { addKey, removeKey, resetKey, publicKeys, listKeys } from './keys.js';
import { newProject, addAsset, publicAsset, normalizeScenes, normalizeMusic, setCanvas, findAsset } from './project.js';
import { runTurn, publicProject } from './director.js';
import { startRender, getJob, QUALITIES, outputSize } from './render.js';
import { saveReview, stats as trainingStats, trainingFile } from './training.js';
import { testGmail } from './gmail.js';
import { hasFfmpeg } from './senses.js';
import { NoKeysError, PROVIDERS } from './llm.js';

// Never let one unexpected error kill the server silently
process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));
process.on('uncaughtException', (e) => console.error('[uncaughtException]', e));

const app = express();
app.use(express.json({ limit: '25mb' }));

const cors = (req, res, next) => { res.setHeader('Access-Control-Allow-Origin', '*'); next(); };
app.use('/assets', cors, express.static(ASSETS_DIR));
app.use('/renders', cors, express.static(RENDERS_DIR));
// no-cache: the browser always checks for a newer app.js/style.css, so updates never get stuck on an old copy
app.use(express.static(path.join(ROOT, 'public'), { setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));

const upload = multer({ dest: path.join(os.tmpdir(), 'edith-uploads'), limits: { fileSize: 2 * 1024 ** 3 } });
const busy = new Set();
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => res.status(400).json({ error: e.message }));
const getChat = (req) => {
  const c = getDb().chats.find((x) => x.id === req.params.id);
  if (!c) throw new Error('Chat not found.');
  return c;
};
const chatView = (c) => ({ id: c.id, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, messages: c.messages.map((m) => ({ role: m.role, content: m.content, ts: m.ts })), project: publicProject(c) });

/* ---------------- settings ---------------- */
const settingsView = () => {
  const s = getDb().settings;
  return {
    keys: publicKeys(), models: s.models,
    instructions: s.instructions, gmail: { address: s.gmail.address, hasPassword: !!s.gmail.appPassword },
  };
};
app.get('/api/health', (req, res) => res.json({ ok: true, time: Date.now(), busy: [...busy] }));
app.get('/api/settings', (req, res) => res.json(settingsView()));
app.put('/api/settings', wrap((req, res) => {
  const s = getDb().settings;
  const b = req.body || {};
  if (typeof b.instructions === 'string') s.instructions = b.instructions.trim();
  if (b.models) for (const p of Object.keys(s.models)) for (const r of ['chat', 'vision', 'audio']) if (typeof b.models[p]?.[r] === 'string') s.models[p][r] = b.models[p][r].trim();
  if (b.gmail) {
    if (typeof b.gmail.address === 'string') s.gmail.address = b.gmail.address.trim();
    if (b.gmail.appPassword) s.gmail.appPassword = b.gmail.appPassword.replace(/\s+/g, '');
  }
  save();
  res.json(settingsView());
}));
app.post('/api/keys', wrap((req, res) => { addKey(req.body.label, req.body.key, req.body.provider); res.json(settingsView()); }));
app.delete('/api/keys/:id', wrap((req, res) => { removeKey(req.params.id); res.json(settingsView()); }));
app.post('/api/keys/:id/reset', wrap((req, res) => { resetKey(req.params.id); res.json(settingsView()); }));
app.post('/api/gmail/test', wrap(async (req, res) => { await testGmail(); res.json({ ok: true }); }));

/* model lists per provider, for the suggestions in Settings */
const modelCache = {};
app.get('/api/models', wrap(async (req, res) => {
  const provider = ['openrouter', 'nvidia', 'huggingface'].includes(req.query.provider) ? req.query.provider : 'openrouter';
  const c = modelCache[provider];
  if (c && Date.now() - c.at < 3600e3) return res.json(c.list);
  const key = listKeys().find((k) => (k.provider || 'openrouter') === provider);
  const headers = key ? { Authorization: `Bearer ${key.key}` } : {};
  const r = await fetch(`${PROVIDERS[provider].url}/models`, { headers });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Could not load the ${provider} model list (${r.status}).`);
  const list = (j.data || []).map((m) => ({
    id: m.id, name: m.name || m.id,
    free: provider === 'openrouter' ? Number(m.pricing?.prompt) === 0 && Number(m.pricing?.completion) === 0 : false,
  }));
  modelCache[provider] = { at: Date.now(), list };
  res.json(list);
}));

app.get('/api/accounts', (req, res) => res.json(getDb().accounts));
app.delete('/api/accounts/:id', (req, res) => { getDb().accounts = getDb().accounts.filter((a) => a.id !== req.params.id); save(); res.json({ ok: true }); });

app.get('/api/training/stats', (req, res) => res.json(trainingStats()));
app.get('/api/training/export', (req, res) => {
  if (!fs.existsSync(trainingFile())) return res.status(404).send('No training data yet.');
  res.download(trainingFile(), 'edith-training.jsonl');
});
app.get('/api/qualities', (req, res) => res.json(Object.entries(QUALITIES).map(([id, q]) => ({ id, label: q.label }))));

/* ---------------- chats ---------------- */
app.get('/api/chats', (req, res) => {
  res.json([...getDb().chats].sort((a, b) => b.updatedAt - a.updatedAt).map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt, stage: c.project.stage })));
});
app.post('/api/chats', (req, res) => {
  const chat = { id: newId('c_'), title: 'New video', createdAt: Date.now(), updatedAt: Date.now(), messages: [], summary: '', summarizedUpTo: 0, project: newProject() };
  getDb().chats.push(chat);
  save();
  res.json(chatView(chat));
});
app.get('/api/chats/:id', wrap((req, res) => res.json(chatView(getChat(req)))));
app.patch('/api/chats/:id', wrap((req, res) => { const c = getChat(req); if (req.body.title) c.title = String(req.body.title).slice(0, 80); save(); res.json({ ok: true }); }));
app.delete('/api/chats/:id', wrap((req, res) => {
  const c = getChat(req);
  getDb().chats = getDb().chats.filter((x) => x.id !== c.id);
  fs.rmSync(path.join(ASSETS_DIR, c.id), { recursive: true, force: true });
  save(); res.json({ ok: true });
}));

app.post('/api/chats/:id/upload', upload.array('files', 20), wrap((req, res) => {
  const chat = getChat(req);
  const out = (req.files || []).map((f) => {
    const name = Buffer.from(f.originalname, 'latin1').toString('utf8');
    return publicAsset(addAsset(chat, { name, tmpPath: f.path, mime: f.mimetype }));
  });
  if (out.length && chat.project.stage === 'questions') { /* stay; the Director decides */ }
  save();
  res.json({ assets: out });
}));

app.delete('/api/chats/:id/assets/:aid', wrap((req, res) => {
  const chat = getChat(req);
  const a = findAsset(chat.project, req.params.aid);
  if (a && a.source !== 'render') fs.rmSync(a.path, { force: true });
  chat.project.assets = chat.project.assets.filter((x) => x.id !== req.params.aid);
  save(); res.json({ ok: true });
}));

/* chat message -> Server-Sent Events stream */
app.post('/api/chats/:id/message', async (req, res) => {
  let chat;
  try { chat = getChat(req); } catch (e) { return res.status(404).json({ error: e.message }); }
  if (busy.has(chat.id)) return res.status(409).json({ error: 'EDITH is still working on the previous message.' });
  const text = String(req.body.text || '').trim();
  if (!text) return res.status(400).json({ error: 'Empty message.' });

  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders?.();
  res.write(': connected\n\n');
  const emit = (ev) => { try { res.write(`data: ${JSON.stringify(ev)}\n\n`); } catch {} };
  busy.add(chat.id);
  const t0 = Date.now();
  console.log(`[turn] start chat=${chat.id} text="${text.slice(0, 40)}"`);
  // keep-alive pings so proxies (like GitHub Codespaces) do not cut the connection while the AI thinks
  const heartbeat = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 8000);
  try {
    await runTurn(chat, text, req.body.attachments || [], emit);
  } catch (e) {
    console.error('[turn error]', e);
    emit({ type: 'error', text: e instanceof NoKeysError ? e.message : `Something went wrong: ${e.message}` });
  } finally {
    clearInterval(heartbeat);
    console.log(`[turn] end chat=${chat.id} after ${Math.round((Date.now() - t0) / 1000)}s`);
    busy.delete(chat.id);
    emit({ type: 'project', project: publicProject(chat) });
    emit({ type: 'done' });
    res.end();
  }
});

/* ---------------- studio edits made by hand ---------------- */
app.put('/api/chats/:id/project', wrap((req, res) => {
  const chat = getChat(req);
  const p = chat.project;
  const b = req.body || {};
  if (Array.isArray(b.scenes)) p.scenes = normalizeScenes(b.scenes, p);
  if (b.music !== undefined) p.music = normalizeMusic(b.music, p);
  if (b.canvasAspect) setCanvas(p, b.canvasAspect);
  chat.updatedAt = Date.now();
  save();
  res.json({ project: publicProject(chat) });
}));

app.post('/api/chats/:id/approve-build', wrap((req, res) => {
  const chat = getChat(req);
  if (!chat.project.scenes.length) throw new Error('Create the frames first.');
  chat.project.buildApproved = true;
  if (!chat.project.animated) chat.project.stage = 'build';
  save(); res.json({ project: publicProject(chat) });
}));

app.post('/api/chats/:id/render', wrap((req, res) => {
  const chat = getChat(req);
  const { quality = '1080p', fps = 30 } = req.body || {};
  if (!QUALITIES[quality]) throw new Error('Unknown quality.');
  if (!chat.project.animated) throw new Error('Animate the video first: press Build.');
  const job = startRender(chat, { quality, fps });
  res.json({ job: job.id, size: outputSize(chat.project.canvas, quality) });
}));
app.get('/api/jobs/:id', wrap((req, res) => {
  const j = getJob(req.params.id);
  if (!j) throw new Error('Unknown job.');
  if (j.status === 'done') {
    const chat = getDb().chats.find((c) => c.id === j.chatId);
    if (chat && chat.project.stage !== 'review' && !j.stageSet) { chat.project.stage = 'review'; j.stageSet = true; save(); }
  }
  res.json(j);
}));

app.post('/api/chats/:id/review', wrap((req, res) => {
  const chat = getChat(req);
  saveReview(chat, req.body || {});
  chat.messages.push({
    role: 'user',
    content: `[Review submitted] Rating ${req.body.rating}/5. ${req.body.comment || ''} Keep: ${req.body.keep || '-'}. Avoid: ${req.body.avoid || '-'}.`,
    ts: Date.now(),
  });
  save();
  res.json({ ok: true, stats: trainingStats() });
}));

/* ---------------- start ---------------- */
app.listen(PORT, async () => {
  console.log(`\n  EDITH is running ->  http://localhost:${PORT}\n`);
  if (!(await hasFfmpeg())) console.log('  ! ffmpeg/ffprobe not found. Install ffmpeg so EDITH can hear audio and see frames.\n');
});
