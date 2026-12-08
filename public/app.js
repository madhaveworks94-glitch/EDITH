// EDITH front-end (no build step). Chat + History + Settings + Studio (frames editor / assets / export / review).
const $ = (s, r = document) => r.querySelector(s);
const STAGES = [['questions', 'Questions'], ['assets', 'Assets'], ['frames', 'Frames'], ['build', 'Build'], ['export', 'Export'], ['review', 'Review']];
const S = { chats: [], chat: null, settings: null, models: null, qualities: null, tab: 'frames', scene: null, el: null, sending: false, attach: [], job: null, saveT: null, scale: 1, stageEl: null, propsEl: null, quality: '1080p', fps: 30, stars: 0 };
const P = () => S.chat?.project;
const curScene = () => P()?.scenes.find((s) => s.id === S.scene);
const rid = (p) => p + Math.random().toString(16).slice(2, 12);

/* ---------- helpers ---------- */
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'selected' || k === 'disabled') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) { if (kid === null || kid === undefined || kid === false) continue; e.append(kid.nodeType ? kid : document.createTextNode(kid)); }
  return e;
}
const httpMsg = (r) => `Server answered ${r.status}${r.statusText ? ' ' + r.statusText : ''} with no details. The EDITH server may have stopped, or the Codespaces connection dropped. Reload the page. If it keeps happening, run in the terminal: tail -n 40 /tmp/edith.log`;
async function api(url, opts = {}) {
  const o = { method: opts.method || 'GET', headers: {} };
  if (opts.body instanceof FormData) o.body = opts.body;
  else if (opts.body !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(opts.body); }
  const r = await fetch(url, o);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || httpMsg(r));
  return j;
}
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const md = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
const setPane = (p) => { $('#app').dataset.pane = p; };

/* ---------- boot ---------- */
async function boot() {
  S.settings = await api('/api/settings');
  renderKeyBadge();
  S.chats = await api('/api/chats');
  const last = localStorage.getItem('edith.chat');
  if (S.chats.length) await openChat(S.chats.find((c) => c.id === last)?.id || S.chats[0].id);
  else await newChat();
  api('/api/qualities').then((q) => { S.qualities = q; if (S.tab === 'export') renderStudio(); });
}

async function refreshChats() { S.chats = await api('/api/chats'); renderSidebar(); }
async function newChat() {
  const c = await api('/api/chats', { method: 'POST' });
  S.chat = c; S.scene = null; S.el = null; S.job = null;
  localStorage.setItem('edith.chat', c.id);
  await refreshChats(); renderAll(); setPane('chat');
}
async function openChat(id) {
  await flushSave();
  S.chat = await api(`/api/chats/${id}`);
  S.scene = null; S.el = null; S.job = null; S.attach = [];
  localStorage.setItem('edith.chat', id);
  renderAll(); renderSidebar(); setPane('chat');
}

/* ---------- sidebar / header / stepper ---------- */
function renderSidebar() {
  const list = $('#chatList'); list.replaceChildren();
  for (const c of S.chats) {
    list.append(h('div', { class: 'chatItem' + (c.id === S.chat?.id ? ' on' : ''), onclick: () => openChat(c.id) },
      h('div', { class: 't' }, c.title, h('br'), h('small', {}, c.stage)),
      h('button', { class: 'x', title: 'Delete', onclick: async (e) => {
        e.stopPropagation();
        if (!confirm('Delete this chat and its files?')) return;
        await api(`/api/chats/${c.id}`, { method: 'DELETE' });
        await refreshChats();
        if (c.id === S.chat?.id) { S.chats.length ? await openChat(S.chats[0].id) : await newChat(); }
      } }, '✕')));
  }
}
function renderKeyBadge() {
  const b = $('#keyBadge'); const keys = S.settings?.keys || [];
  const cur = keys.find((k) => k.current);
  b.className = 'badge' + (cur ? '' : ' warn');
  b.textContent = cur ? `🔑 ${cur.label} · ${keys.length} key${keys.length > 1 ? 's' : ''}` : '⚠ Add API key';
}
function renderStepper() {
  const st = P()?.stage; const idx = STAGES.findIndex((s) => s[0] === st);
  const ol = $('#stepper'); ol.replaceChildren();
  STAGES.forEach(([id, label], i) => ol.append(h('li', { class: i < idx ? 'done' : i === idx ? 'on' : '' }, `${i + 1}. ${label}`)));
}

/* ---------- chat ---------- */
function renderMessages() {
  const box = $('#messages'); box.replaceChildren();
  $('#chatTitle').textContent = S.chat?.title || 'EDITH';
  if (!S.chat.messages.length) {
    box.append(h('div', { class: 'empty' }, h('h2', {}, 'I am EDITH'), h('p', {}, 'Tell me the video you want. I am your Director: I will ask the right questions, collect assets, build editable frames, animate them and render the MP4.'), h('p', { class: 'note' }, 'Start with something like: “A 30 second promo for my coffee shop for Instagram Reels.”')));
    return;
  }
  for (const m of S.chat.messages) box.append(bubble(m.role, m.content));
  box.scrollTop = box.scrollHeight;
}
function bubble(role, text, cls = '') {
  if (cls === 'err' && !String(text ?? '').trim()) text = 'Something went wrong, but the server gave no details. Reload the page and check the terminal log: tail -n 40 /tmp/edith.log';
  const b = h('div', { class: `msg ${role} ${cls}` }); b.innerHTML = md(text); return b;
}
function renderAttach() {
  const bar = $('#attachBar'); bar.replaceChildren();
  for (const a of S.attach) bar.append(h('span', { class: 'chip' }, `📎 ${a.name}`, h('button', { onclick: () => { S.attach = S.attach.filter((x) => x.id !== a.id); renderAttach(); } }, '✕')));
}

async function send(text) {
  text = (text ?? '').trim();
  if ((!text && !S.attach.length) || S.sending) return;
  if (!text) text = 'I attached some files.';
  await flushSave();
  S.sending = true; $('#sendBtn').disabled = true;
  const ids = S.attach.map((a) => a.id);
  const names = S.attach.map((a) => a.name);
  S.attach = []; renderAttach();
  const box = $('#messages');
  if (!S.chat.messages.length) box.replaceChildren();
  const shown = text + (names.length ? `\n📎 ${names.join(', ')}` : '');
  S.chat.messages.push({ role: 'user', content: shown });
  box.append(bubble('user', shown));
  const live = h('div', { class: 'msg assistant live' }, h('div', { class: 'status' }, h('span', { class: 'pulse' }), h('span', { class: 'stxt' }, 'Thinking…')));
  box.append(live); box.scrollTop = box.scrollHeight;
  const setStatus = (t) => { const x = live.querySelector('.stxt'); if (x) x.textContent = t; box.scrollTop = box.scrollHeight; };
  try {
    const res = await fetch(`/api/chats/${S.chat.id}/message`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, attachments: ids }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || httpMsg(res));
    const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
    let finished = false;
    try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 2);
        if (!line.startsWith('data:')) continue;
        const ev = JSON.parse(line.slice(5));
        if (ev.type === 'text' || ev.type === 'error' || ev.type === 'done') finished = true;
        if (ev.type === 'tool') setStatus('⚙ ' + ev.text);
        else if (ev.type === 'status') setStatus(ev.text);
        else if (ev.type === 'text') { live.replaceWith(bubble('assistant', ev.text)); S.chat.messages.push({ role: 'assistant', content: ev.text }); }
        else if (ev.type === 'error') { live.replaceWith(bubble('assistant', ev.text, 'err')); if (/key/i.test(ev.text)) refreshSettings(); }
        else if (ev.type === 'project') { S.chat.project = ev.project; renderStepper(); renderStudio(); }
      }
    }
    } catch (_) { /* connection dropped while reading */ }
    if (!finished) {
      // The server keeps working even if the connection drops. Look for the saved answer.
      const ok = await recoverReply(live, S.chat.messages.length);
      if (!ok) live.replaceWith(bubble('assistant', 'The connection dropped and no answer arrived yet. Reload the page and open this chat from History. If it keeps happening, run in the terminal: tail -n 40 /tmp/edith.log', 'err'));
    }
  } catch (e) {
    live.replaceWith(bubble('assistant', e.message, 'err'));
  } finally {
    S.sending = false; $('#sendBtn').disabled = false;
    box.scrollTop = box.scrollHeight;
    refreshChats(); refreshSettings();
    S.chat.title = S.chats.find((c) => c.id === S.chat.id)?.title || S.chat.title;
  }
}

async function recoverReply(live, n) {
  const x = live.querySelector('.stxt'); if (x) x.textContent = 'Connection dropped. EDITH may still be working. Checking…';
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    try {
      const c = await api(`/api/chats/${S.chat.id}`);
      if (c.messages.length >= n + 1 && c.messages[c.messages.length - 1].role === 'assistant') { S.chat = c; renderMessages(); renderStepper(); renderStudio(); return true; }
    } catch (_) { /* server may be restarting; keep trying */ }
  }
  return false;
}

async function uploadFiles(files) {
  if (!files.length) return;
  const fd = new FormData(); for (const f of files) fd.append('files', f);
  toast(`Uploading ${files.length} file(s)…`);
  try {
    const r = await api(`/api/chats/${S.chat.id}/upload`, { method: 'POST', body: fd });
    P().assets.push(...r.assets); S.attach.push(...r.assets);
    renderAttach(); renderStudio(); toast('Added. Press send and I will look at it.');
  } catch (e) { toast(e.message); }
}

/* ---------- studio ---------- */
function renderStudio() {
  const tabs = $('#studioTabs'); tabs.replaceChildren();
  for (const [id, label] of [['frames', 'Frames'], ['assets', 'Assets'], ['export', 'Export'], ['review', 'Review']])
    tabs.append(h('button', { class: S.tab === id ? 'on' : '', onclick: () => { flushSave(); S.tab = id; renderStudio(); } }, label));
  const body = $('#studioBody'); body.replaceChildren();
  S.stageEl = null; S.propsEl = null;
  if (!P()) return;
  ({ frames: renderFrames, assets: renderAssets, export: renderExport, review: renderReview })[S.tab](body);
}
function renderAll() { renderSidebar(); renderStepper(); renderMessages(); renderAttach(); renderStudio(); }

/* --- scene drawing (same look as the Remotion render) --- */
function fillStage(stage, scene, interactive) {
  const c = P().canvas;
  stage.style.width = c.w + 'px'; stage.style.height = c.h + 'px';
  const bg = scene.background;
  stage.style.backgroundImage = ''; stage.style.background = '';
  if (bg.type === 'image') { stage.style.backgroundImage = `url("${bg.value}")`; stage.style.backgroundSize = 'cover'; }
  else stage.style.background = bg.value;
  stage.replaceChildren();
  for (const el of scene.elements) if (el.type !== 'audio') stage.append(elDOM(el, interactive));
}
const FLEX = { left: 'flex-start', center: 'center', right: 'flex-end', top: 'flex-start', bottom: 'flex-end' };
function elDOM(el, interactive) {
  const sel = interactive && S.el === el.id;
  const d = h('div', { class: 'el' + (sel ? ' sel' : ''), 'data-id': el.id, style: { left: el.x + 'px', top: el.y + 'px', width: el.w + 'px', height: el.h + 'px', opacity: el.opacity ?? 1, transform: `rotate(${el.rotation || 0}deg)` } });
  if (el.type === 'text') {
    d.append(h('div', { style: {
      width: '100%', height: '100%', boxSizing: 'border-box', display: 'flex', alignItems: FLEX[el.valign || 'center'], justifyContent: FLEX[el.align || 'center'],
      textAlign: el.align || 'center', whiteSpace: 'pre-wrap', fontFamily: `'${el.fontFamily || 'Inter'}', sans-serif`, fontSize: el.fontSize + 'px', fontWeight: el.fontWeight, color: el.color,
      lineHeight: el.lineHeight, letterSpacing: (el.letterSpacing || 0) + 'px', textShadow: el.shadow ? '0 6px 30px rgba(0,0,0,.45)' : '', background: el.bg || '', padding: (el.padding || 0) + 'px', borderRadius: (el.radius || 0) + 'px',
    } }, el.text));
  } else if (el.type === 'shape') {
    Object.assign(d.style, { background: el.fill, borderRadius: el.shape === 'circle' ? '50%' : (el.radius || 0) + 'px', border: el.stroke && el.strokeWidth ? `${el.strokeWidth}px solid ${el.stroke}` : '', boxSizing: 'border-box' });
  } else {
    d.style.overflow = 'hidden'; d.style.borderRadius = (el.radius || 0) + 'px';
    const st = { width: '100%', height: '100%', objectFit: el.fit || 'cover', pointerEvents: 'none' };
    if (el.src) d.append(el.type === 'video' ? h('video', { src: el.src, muted: true, preload: 'metadata', style: st }) : h('img', { src: el.src, draggable: 'false', style: st }));
  }
  if (sel) {
    d.style.overflow = 'visible';
    if (el.tag) d.append(h('span', { class: 'tagLabel' }, '@' + el.tag));
    d.append(h('div', { class: 'rh' }));
  }
  return d;
}
function mountScaled(wrap, stage, c, fixedW) {
  const fit = () => { const s = (fixedW || wrap.clientWidth) / c.w; stage.style.transform = `scale(${s})`; if (!fixedW) S.scale = s; };
  wrap.append(stage); requestAnimationFrame(fit);
  if (!fixedW) new ResizeObserver(fit).observe(wrap);
}
const refreshStage = () => { if (S.stageEl && curScene()) fillStage(S.stageEl, curScene(), true); };

/* --- save --- */
function queueSave() { clearTimeout(S.saveT); S.saveT = setTimeout(flushSave, 500); }
async function flushSave() {
  if (!S.saveT || !S.chat) return;
  clearTimeout(S.saveT); S.saveT = null;
  try { await api(`/api/chats/${S.chat.id}/project`, { method: 'PUT', body: { scenes: P().scenes, music: P().music } }); } catch (e) { toast('Save failed: ' + e.message); }
}
function changed() { refreshStage(); queueSave(); }

/* --- Frames tab --- */
function newScene() { return { id: rid('s_'), name: `Scene ${P().scenes.length + 1}`, duration: 3, background: { type: 'color', value: '#0b0b12' }, transition: { type: 'none', duration: 0.5 }, notes: '', elements: [] }; }
function newEl(type, extra = {}) {
  const c = P().canvas;
  const base = { id: rid('e_'), type, tag: '', rotation: 0, opacity: 1, anim: { in: 'none', out: 'none', loop: 'none', delay: 0, duration: 0.6 } };
  const d = {
    text: { x: 160, y: Math.round(c.h / 2 - 120), w: c.w - 320, h: 240, text: 'New text', fontSize: 96, fontWeight: 700, color: '#ffffff', fontFamily: 'Inter', align: 'center', valign: 'center', lineHeight: 1.15, letterSpacing: 0, shadow: false, bg: '', padding: 0, radius: 0 },
    shape: { x: Math.round(c.w / 2 - 300), y: Math.round(c.h / 2 - 200), w: 600, h: 400, shape: 'rect', fill: '#6d5efc', radius: 24, stroke: '', strokeWidth: 0 },
    image: { x: 0, y: 0, w: c.w, h: c.h, fit: 'cover', radius: 0, asset_id: '', src: '', volume: 1 },
    video: { x: 0, y: 0, w: c.w, h: c.h, fit: 'cover', radius: 0, asset_id: '', src: '', volume: 1, muted: false, startFrom: 0 },
    audio: { x: 0, y: 0, w: 10, h: 10, asset_id: '', src: '', volume: 1 },
  }[type];
  return { ...base, ...d, ...extra };
}

function renderFrames(body) {
  const p = P();
  if (!p.scenes.length) {
    body.append(h('div', { class: 'empty' }, h('h2', {}, 'Frames appear here'), h('p', {}, 'Answer the Director’s questions and share your assets. Then every frame shows up here and you can drag, edit and tag any element.')));
    return;
  }
  if (!curScene()) S.scene = p.scenes[0].id;
  const c = p.canvas;

  const strip = h('div', { class: 'strip' });
  p.scenes.forEach((s, i) => {
    const w = h('div', { style: { position: 'relative', width: '150px', height: Math.round((150 * c.h) / c.w) + 'px', overflow: 'hidden' } });
    const st = h('div', { class: 'stage' }); fillStage(st, s, false); mountScaled(w, st, c, 150);
    strip.append(h('div', { class: 'thumb' + (s.id === S.scene ? ' on' : ''), onclick: () => { S.scene = s.id; S.el = null; renderStudio(); } }, w, h('span', { class: 'n' }, `${i + 1}. ${s.name} · ${s.duration}s`)));
  });
  strip.append(h('button', { class: 'btn small', onclick: () => { const s = newScene(); p.scenes.push(s); S.scene = s.id; S.el = null; queueSave(); renderStudio(); } }, '+ Scene'));
  body.append(strip);

  const wrap = h('div', { class: 'stagewrap', style: { aspectRatio: `${c.w} / ${c.h}` } });
  const stage = h('div', { class: 'stage' }); S.stageEl = stage;
  fillStage(stage, curScene(), true); mountScaled(wrap, stage, c);
  wrap.addEventListener('pointerdown', onStageDown);
  body.append(wrap);

  const assetSel = h('select', { onchange: (e) => {
    const a = p.assets.find((x) => x.id === e.target.value); e.target.value = ''; if (!a) return;
    const el = newEl(a.kind === 'audio' ? 'audio' : a.kind === 'video' ? 'video' : 'image', { asset_id: a.id, src: a.url });
    curScene().elements.push(el); S.el = el.id; queueSave(); renderStudio();
  } }, h('option', { value: '' }, '+ Media…'), p.assets.filter((a) => ['image', 'video', 'audio'].includes(a.kind)).map((a) => h('option', { value: a.id }, `${a.kind}: ${a.name}`)));
  const add = (t) => () => { const el = newEl(t); curScene().elements.push(el); S.el = el.id; queueSave(); renderStudio(); };
  body.append(h('div', { class: 'row' },
    h('button', { class: 'btn small', onclick: add('text') }, '+ Text'),
    h('button', { class: 'btn small', onclick: add('shape') }, '+ Shape'),
    h('div', { style: { width: '140px' } }, assetSel),
    h('button', { class: 'btn small danger', onclick: () => { const s = curScene(); if (!S.el) return toast('Tap an element first.'); s.elements = s.elements.filter((e) => e.id !== S.el); S.el = null; queueSave(); renderStudio(); } }, '🗑 Element'),
    h('button', { class: 'btn small', onclick: () => { const s = JSON.parse(JSON.stringify(curScene())); s.id = rid('s_'); s.name += ' copy'; s.elements.forEach((e) => (e.id = rid('e_'))); p.scenes.splice(p.scenes.findIndex((x) => x.id === S.scene) + 1, 0, s); S.scene = s.id; queueSave(); renderStudio(); } }, '⎘ Scene'),
    h('button', { class: 'btn small danger', onclick: () => { if (p.scenes.length < 2) return toast('Keep at least one scene.'); p.scenes = p.scenes.filter((s) => s.id !== S.scene); S.scene = null; S.el = null; queueSave(); renderStudio(); } }, '🗑 Scene')));

  S.propsEl = h('div', { class: 'panel' }); body.append(S.propsEl); renderProps();

  // ask the AI about the selected element
  const ask = h('input', { type: 'text', placeholder: 'Ask the Director to change this…' });
  const go = () => {
    const t = ask.value.trim(); if (!t) return;
    const s = curScene(); const el = s.elements.find((e) => e.id === S.el);
    if (el && !el.tag) { el.tag = `${el.type}-${s.elements.indexOf(el) + 1}`; queueSave(); }
    ask.value = ''; setPane('chat');
    send(el ? `Change @${el.tag} (scene "${s.name}"): ${t}` : `About scene "${s.name}": ${t}`);
  };
  ask.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  body.append(h('div', { class: 'panel' }, h('h4', {}, 'Ask the AI'), h('div', { class: 'row' }, h('div', { style: { flex: 1 } }, ask), h('button', { class: 'btn primary small', onclick: go }, 'Send')), h('div', { class: 'note' }, 'Tip: select an element first. Give elements a tag, then say “@hero-title bigger” in chat.')));

  if (!p.animated) {
    body.append(h('button', { class: 'btn primary', onclick: buildNow }, p.buildApproved ? '✨ Build requested…' : '✨ Frames look good. Build the video'));
  }
}

async function buildNow() {
  try { await flushSave(); const r = await api(`/api/chats/${S.chat.id}/approve-build`, { method: 'POST' }); S.chat.project = r.project; renderStepper(); renderStudio(); setPane('chat'); send('build'); } catch (e) { toast(e.message); }
}

function onStageDown(e) {
  const s = curScene(); if (!s) return;
  const t = e.target.closest('.el'); const rh = e.target.closest('.rh');
  if (!t) { S.el = null; refreshStage(); renderProps(); return; }
  const el = s.elements.find((x) => x.id === t.dataset.id); if (!el) return;
  e.preventDefault();
  const mode = rh ? 'resize' : 'move';
  const sx = e.clientX, sy = e.clientY, ox = el.x, oy = el.y, ow = el.w, oh = el.h;
  const reselect = S.el !== el.id; S.el = el.id;
  refreshStage(); if (reselect || true) renderProps();
  const move = (ev) => {
    const dx = (ev.clientX - sx) / S.scale, dy = (ev.clientY - sy) / S.scale;
    if (mode === 'move') { el.x = Math.round(ox + dx); el.y = Math.round(oy + dy); } else { el.w = Math.max(20, Math.round(ow + dx)); el.h = Math.max(20, Math.round(oh + dy)); }
    const n = S.stageEl.querySelector(`[data-id="${el.id}"]`);
    if (n) Object.assign(n.style, { left: el.x + 'px', top: el.y + 'px', width: el.w + 'px', height: el.h + 'px' });
    for (const k of ['x', 'y', 'w', 'h']) { const i = S.propsEl?.querySelector(`[data-k="${k}"]`); if (i) i.value = el[k]; }
  };
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); queueSave(); };
  addEventListener('pointermove', move); addEventListener('pointerup', up);
}

/* property fields */
function field(label, obj, key, o = {}) {
  const type = o.type || 'text';
  let input;
  const set = (v) => { obj[key] = v; o.after?.(); changed(); };
  if (type === 'select') input = h('select', { 'data-k': key, onchange: (e) => set(o.num ? Number(e.target.value) : e.target.value) }, o.options.map((op) => { const [v, l] = Array.isArray(op) ? op : [op, op]; return h('option', { value: v, selected: String(obj[key]) === String(v) }, l); }));
  else if (type === 'check') input = h('input', { type: 'checkbox', 'data-k': key, checked: !!obj[key], onchange: (e) => set(e.target.checked), style: { width: '22px', height: '22px' } });
  else if (type === 'textarea') input = h('textarea', { rows: 3, 'data-k': key, value: obj[key] ?? '', oninput: (e) => set(e.target.value) });
  else if (type === 'color') {
    const hex = /^#[0-9a-f]{6}$/i.test(obj[key] || '');
    const txt = h('input', { type: 'text', 'data-k': key, value: obj[key] ?? '', oninput: (e) => { set(e.target.value); if (/^#[0-9a-f]{6}$/i.test(e.target.value) && col) col.value = e.target.value; } });
    const col = hex ? h('input', { type: 'color', value: obj[key], oninput: (e) => { txt.value = e.target.value; set(e.target.value); } }) : null;
    input = h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, txt, col);
  } else input = h('input', { type, 'data-k': key, step: o.step, min: o.min, max: o.max, value: obj[key] ?? '', oninput: (e) => set(type === 'number' ? Number(e.target.value) : e.target.value) });
  return h('label', { class: o.full ? 'full' : '' }, label, input);
}

function renderProps() {
  const box = S.propsEl; if (!box) return; box.replaceChildren();
  const s = curScene(); const p = P();
  const el = s.elements.find((e) => e.id === S.el);
  if (!el) {
    box.append(h('h4', {}, `Scene · ${s.name}`),
      h('div', { class: 'f' },
        field('Name', s, 'name'), field('Duration (s)', s, 'duration', { type: 'number', step: 0.5, min: 0.5 }),
        field('Background (color / gradient)', s.background, 'value', { type: 'color', full: true, after: () => { s.background.type = /^(https?:|\/assets\/)/.test(s.background.value) ? 'image' : /gradient/.test(s.background.value) ? 'gradient' : 'color'; } }),
        field('Transition into this scene', s.transition, 'type', { type: 'select', options: ['none', 'fade', 'slide', 'wipe', 'flip'] }),
        field('Transition (s)', s.transition, 'duration', { type: 'number', step: 0.1, min: 0.1 })),
      h('div', { class: 'note' }, 'Tap an element on the frame to edit it. Drag to move, drag the round handle to resize.'));
    return;
  }
  const f = [];
  f.push(field('Tag (for @mention)', el, 'tag', { after: () => { el.tag = el.tag.replace(/[^\w-]/g, ''); } }));
  f.push(h('div', { class: 'note', style: { alignSelf: 'end' } }, `type: ${el.type}`));
  const nums = h('div', { class: 'grid full' }, ['x', 'y', 'w', 'h'].map((k) => field(k.toUpperCase(), el, k, { type: 'number' })), field('Rotate', el, 'rotation', { type: 'number' }), field('Opacity', el, 'opacity', { type: 'number', step: 0.05, min: 0, max: 1 }));
  if (el.type === 'text') {
    f.push(field('Text', el, 'text', { type: 'textarea', full: true }),
      field('Size', el, 'fontSize', { type: 'number' }), field('Weight', el, 'fontWeight', { type: 'select', num: true, options: [400, 700, 900] }),
      field('Color', el, 'color', { type: 'color' }), field('Font', el, 'fontFamily', { type: 'select', options: ['Inter', 'Poppins', 'Montserrat', 'Bebas Neue', 'Playfair Display'] }),
      field('Align', el, 'align', { type: 'select', options: ['left', 'center', 'right'] }), field('Vertical', el, 'valign', { type: 'select', options: ['top', 'center', 'bottom'] }),
      field('Line height', el, 'lineHeight', { type: 'number', step: 0.05 }), field('Shadow', el, 'shadow', { type: 'check' }),
      field('Box color', el, 'bg', { type: 'color' }), field('Padding', el, 'padding', { type: 'number' }));
  } else if (el.type === 'shape') {
    f.push(field('Shape', el, 'shape', { type: 'select', options: ['rect', 'circle'] }), field('Fill', el, 'fill', { type: 'color' }), field('Corner radius', el, 'radius', { type: 'number' }));
  } else if (el.type === 'image' || el.type === 'video') {
    const opts = [['', '(none)'], ...p.assets.filter((a) => a.kind === el.type).map((a) => [a.id, a.name])];
    f.push(field('Source', el, 'asset_id', { type: 'select', options: opts, after: () => { el.src = p.assets.find((a) => a.id === el.asset_id)?.url || ''; } }),
      field('Fit', el, 'fit', { type: 'select', options: ['cover', 'contain', 'fill'] }), field('Corner radius', el, 'radius', { type: 'number' }));
    if (el.type === 'video') f.push(field('Muted', el, 'muted', { type: 'check' }), field('Volume', el, 'volume', { type: 'number', step: 0.1, min: 0, max: 1 }), field('Start at (s)', el, 'startFrom', { type: 'number', step: 0.5, min: 0 }));
  }
  if (p.animated) {
    el.anim = el.anim || {};
    f.push(h('h4', { class: 'full' }, 'Motion'),
      field('In', el.anim, 'in', { type: 'select', options: ['none', 'fade', 'slide-up', 'slide-down', 'slide-left', 'slide-right', 'zoom-in', 'pop', 'blur-in', 'typewriter'] }),
      field('Out', el.anim, 'out', { type: 'select', options: ['none', 'fade', 'slide-up', 'slide-down', 'slide-left', 'slide-right', 'zoom-out'] }),
      field('Loop', el.anim, 'loop', { type: 'select', options: ['none', 'float', 'pulse', 'kenburns'] }),
      field('Delay (s)', el.anim, 'delay', { type: 'number', step: 0.1, min: 0 }), field('Duration (s)', el.anim, 'duration', { type: 'number', step: 0.1, min: 0.1 }));
  }
  box.append(h('h4', {}, `Element · ${el.tag ? '@' + el.tag : el.type}`), h('div', { class: 'f' }, f[0], f[1], nums, f.slice(2)));
}

/* --- Assets tab --- */
function renderAssets(body) {
  const p = P();
  const pick = h('input', { type: 'file', multiple: true, hidden: true, onchange: (e) => { uploadFiles([...e.target.files]); e.target.value = ''; } });
  body.append(h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => pick.click() }, '+ Upload files'), pick, h('span', { class: 'note' }, 'Footage, photos, logos, music, voiceover, scripts, references.')));
  if (!p.assets.length) { body.append(h('div', { class: 'empty' }, h('p', {}, 'No assets yet. Upload files, or ask the Director to collect free ones from the web.'))); return; }
  const grid = h('div', { class: 'assetGrid' });
  for (const a of p.assets) {
    const pv = a.kind === 'image' ? h('img', { src: a.url }) : a.kind === 'video' ? h('video', { src: a.url, controls: true, preload: 'metadata' }) : a.kind === 'audio' ? h('audio', { src: a.url, controls: true }) : h('div', { class: 'note' }, a.kind);
    const acts = h('div', { class: 'row' });
    if (['image', 'video', 'audio'].includes(a.kind) && p.scenes.length) acts.append(h('button', { class: 'btn small', onclick: () => {
      const s = curScene() || p.scenes[0];
      const el = newEl(a.kind, { asset_id: a.id, src: a.url }); s.elements.push(el); S.scene = s.id; S.el = el.id; queueSave(); S.tab = 'frames'; renderStudio(); toast(`Added to ${s.name}`);
    } }, 'Use'));
    if (a.kind === 'audio') acts.append(h('button', { class: 'btn small', onclick: () => { p.music = { asset_id: a.id, src: a.url, volume: 0.3 }; queueSave(); toast('Set as background music'); } }, '♪ Music'));
    acts.append(h('button', { class: 'btn small danger', onclick: async () => { await api(`/api/chats/${S.chat.id}/assets/${a.id}`, { method: 'DELETE' }); p.assets = p.assets.filter((x) => x.id !== a.id); renderStudio(); } }, '🗑'));
    grid.append(h('div', { class: 'asset' }, h('div', { class: 'pv' }, pv), h('div', { class: 'm' }, h('b', { title: a.name }, a.name), h('span', { class: 'note' }, `${a.kind}${a.source && a.source !== 'upload' ? ' · ' + a.source : ''}`), acts)));
  }
  body.append(grid);
}

/* --- Export tab --- */
function renderExport(body) {
  const p = P();
  if (!p.scenes.length) { body.append(h('div', { class: 'empty' }, h('p', {}, 'Nothing to export yet. Frames come first.'))); return; }
  if (!p.animated) {
    body.append(h('div', { class: 'panel' }, h('h4', {}, 'Step 4 · Build'), h('p', { class: 'note' }, 'Happy with every frame? Press Build. The Director adds smooth animation to every frame and element, transitions and music, then you pick quality here.'), h('button', { class: 'btn primary', onclick: buildNow }, p.buildApproved ? '✨ Build requested. Tap to resend' : '✨ Build the video')));
    return;
  }
  const q = S.qualities || [{ id: '1080p', label: '1080p Full HD' }];
  const info = h('div', { class: 'note' });
  const upd = () => { const c = p.canvas; const short = { '720p': 720, '1080p': 1080, '1440p': 1440, '3k': 1620, '4k': 2160 }[S.quality]; const s = short / Math.min(c.w, c.h); info.textContent = `Output: ${Math.round((c.w * s) / 2) * 2} × ${Math.round((c.h * s) / 2) * 2} · ${S.fps} fps · MP4 (H.264)`; };
  const qs = h('select', { onchange: (e) => { S.quality = e.target.value; upd(); } }, q.map((x) => h('option', { value: x.id, selected: x.id === S.quality }, x.label)));
  const fs = h('select', { onchange: (e) => { S.fps = Number(e.target.value); upd(); } }, [30, 60].map((x) => h('option', { value: x, selected: x === S.fps }, `${x} fps`)));
  upd();
  const bar = h('div', { class: 'bar' }, h('i')); const status = h('div', { class: 'note' });
  const btn = h('button', { class: 'btn primary', onclick: async () => {
    try { await flushSave(); const r = await api(`/api/chats/${S.chat.id}/render`, { method: 'POST', body: { quality: S.quality, fps: S.fps } }); S.job = { id: r.job, status: 'preparing', progress: 0 }; btn.disabled = true; poll(); } catch (e) { toast(e.message); }
  } }, '🎬 Render video');
  body.append(h('div', { class: 'panel' }, h('h4', {}, 'Step 5 · Quality & fps'), h('div', { class: 'f' }, h('label', {}, 'Quality', qs), h('label', {}, 'Frame rate', fs)), info, btn, bar, status));
  const out = h('div', { class: 'panel', style: { display: 'none' } }); body.append(out);
  const show = (url) => { out.style.display = ''; out.replaceChildren(h('h4', {}, 'Your video'), h('video', { class: 'result', src: url, controls: true }), h('a', { class: 'btn primary', href: url, download: '' }, '⬇ Download MP4'), h('div', { class: 'note' }, 'Now tell me how it turned out in the Review tab. It trains EDITH.')); };
  const last = p.renders[p.renders.length - 1]; if (last) show(last.url);
  const paint = () => { const j = S.job; if (!j) return; bar.firstChild.style.width = (j.progress || 0) + '%'; status.textContent = j.status === 'error' ? 'Error: ' + j.error : { preparing: 'Preparing (first time downloads Chrome)…', bundling: 'Bundling Remotion project…', rendering: `Rendering… ${j.progress}%`, done: 'Done!' }[j.status] || j.status; if (j.status === 'error') btn.disabled = false; };
  async function poll() {
    try {
      const j = await api(`/api/jobs/${S.job.id}`); S.job = j; if (!bar.isConnected) return; paint();
      if (j.status === 'done') { btn.disabled = false; S.chat = await api(`/api/chats/${S.chat.id}`); renderStepper(); show(j.url); return; }
      if (j.status !== 'error') setTimeout(poll, 1000);
    } catch (e) { status.textContent = e.message; }
  }
  if (S.job && S.job.status !== 'done' && S.job.status !== 'error') { btn.disabled = true; paint(); poll(); }
}

/* --- Review tab --- */
function renderReview(body) {
  const p = P();
  if (!p.renders.length) { body.append(h('div', { class: 'empty' }, h('p', {}, 'Render your video first, then review it here. Your review is saved as training data so EDITH improves for you.'))); return; }
  const last = p.renders[p.renders.length - 1];
  const stars = h('div', { class: 'stars' });
  const draw = () => { stars.replaceChildren(...[1, 2, 3, 4, 5].map((n) => h('span', { class: n <= S.stars ? 'on' : '', onclick: () => { S.stars = n; draw(); } }, '★'))); };
  draw();
  const comment = h('textarea', { rows: 3, placeholder: 'How did it turn out?' });
  const keep = h('textarea', { rows: 2, placeholder: 'What should EDITH keep doing?' });
  const avoid = h('textarea', { rows: 2, placeholder: 'What should EDITH avoid next time?' });
  body.append(h('div', { class: 'panel' }, h('h4', {}, 'Step 6 · Review'), h('video', { class: 'result', src: last.url, controls: true }), stars, comment, keep, avoid,
    h('button', { class: 'btn primary', onclick: async () => {
      if (!S.stars) return toast('Pick a star rating first.');
      try { const r = await api(`/api/chats/${S.chat.id}/review`, { method: 'POST', body: { rating: S.stars, comment: comment.value, keep: keep.value, avoid: avoid.value } }); toast(`Saved to training data (${r.stats.count} reviews)`); S.stars = 0; comment.value = keep.value = avoid.value = ''; draw(); } catch (e) { toast(e.message); }
    } }, 'Save review'),
    h('div', { class: 'note' }, 'EDITH stores what the Director made, what you corrected by hand, and your notes. It reads the latest lessons before every new video.')));
}

/* ---------- settings ---------- */
const PROVS = [['nvidia', 'NVIDIA'], ['huggingface', 'Hugging Face'], ['openrouter', 'OpenRouter']];
const PROV_HELP = {
  nvidia: 'Key starts with nvapi-. Get it at build.nvidia.com. Audio is not supported by NVIDIA chat models, leave Hearing empty.',
  huggingface: 'Token starts with hf_ (needs "Inference Providers" permission). Hearing = a Whisper speech model (transcript only).',
  openrouter: 'Key starts with sk-or-. Hearing = a chat model that accepts audio (full music analysis).',
};
async function refreshSettings() { try { S.settings = await api('/api/settings'); renderKeyBadge(); } catch {} }
async function openSettings() {
  await refreshSettings();
  drawSettings(); $('#settings').showModal();
  for (const [p] of PROVS) {
    api(`/api/models?provider=${p}`).then((list) => { const dl = $(`#ml-${p}`); if (dl) dl.replaceChildren(...list.slice(0, 600).map((x) => h('option', { value: x.id }, `${x.free ? '[free] ' : ''}${x.name}`))); }).catch(() => {});
  }
}
function drawSettings() {
  const s = S.settings; const dlg = $('#settings'); dlg.replaceChildren();
  const label = h('input', { type: 'text', placeholder: 'Label (optional)' });
  const key = h('input', { type: 'password', placeholder: 'Paste key (nvapi-… / hf_… / sk-or-…)' });
  const provSel = h('select', {}, h('option', { value: '' }, 'Auto-detect'), PROVS.map(([id, n]) => h('option', { value: id }, n)));
  const fmtUntil = (k) => (k.until ? ` until ${new Date(k.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '');
  const keysBox = h('div', { class: 'f', style: { gridTemplateColumns: '1fr' } }, s.keys.length ? s.keys.map((k, i) => h('div', { class: 'keyrow' },
    h('div', {}, h('b', {}, `${i + 1}. ${k.label}`), ' ', h('span', { class: 'note' }, `${k.providerLabel} · ${k.masked} · used ${k.uses}×`), k.reason ? h('div', { class: 'note' }, k.reason) : null),
    h('div', { class: 'row' }, k.current ? h('span', { class: 'st current' }, 'in use') : null, h('span', { class: 'st ' + k.status }, k.status + fmtUntil(k)),
      k.status !== 'ok' ? h('button', { class: 'btn small', onclick: async () => { S.settings = await api(`/api/keys/${k.id}/reset`, { method: 'POST' }); renderKeyBadge(); drawSettings(); } }, 'Re-enable') : null,
      h('button', { class: 'btn small danger', onclick: async () => { S.settings = await api(`/api/keys/${k.id}`, { method: 'DELETE' }); renderKeyBadge(); drawSettings(); } }, '🗑')))) : h('div', { class: 'note' }, 'No keys yet.'));

  // models per provider
  const mi = {};
  const modelBox = h('div', { class: 'f', style: { gridTemplateColumns: '1fr' } }, PROVS.map(([p, name]) => {
    mi[p] = {};
    const m = s.models[p] || {};
    const used = s.keys.some((k) => k.provider === p);
    const mk = (role, text) => { mi[p][role] = h('input', { type: 'text', value: m[role] || '', list: `ml-${p}`, placeholder: role === 'audio' && p === 'nvidia' ? '(not supported)' : '' }); return h('label', {}, text, mi[p][role]); };
    return h('details', { open: used }, h('summary', { style: { cursor: 'pointer', padding: '6px 0' } }, `${name} models${used ? '' : ' (no key added)'}`),
      h('datalist', { id: `ml-${p}` }),
      h('div', { class: 'note' }, PROV_HELP[p]),
      h('div', { class: 'f', style: { gridTemplateColumns: '1fr', marginTop: '8px' } }, mk('chat', 'Director (must support tools)'), mk('vision', 'Vision (sees frames, must accept images)'), mk('audio', 'Hearing')));
  }));

  const gAddr = h('input', { type: 'text', value: s.gmail.address, placeholder: 'you@gmail.com' }); const gPass = h('input', { type: 'password', placeholder: s.gmail.hasPassword ? 'saved (type to replace)' : '16-letter app password' });
  const instr = h('textarea', { rows: 3, placeholder: 'Always do / never do… (brand rules, language, style)' }); instr.value = s.instructions || '';
  const accBox = h('div', { class: 'f', style: { gridTemplateColumns: '1fr' } }); const trainBox = h('div', { class: 'note' }, 'Loading…');
  api('/api/accounts').then((a) => a.length ? accBox.replaceChildren(...a.map((x) => h('div', { class: 'keyrow' }, h('div', {}, h('b', {}, x.site), h('div', { class: 'note' }, x.username)), h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: (e) => { e.target.textContent = x.password; } }, 'Show password'), h('button', { class: 'btn small danger', onclick: async () => { await api(`/api/accounts/${x.id}`, { method: 'DELETE' }); drawSettings(); } }, '🗑'))))) : (accBox.textContent = 'No accounts created by the agent yet.'));
  api('/api/training/stats').then((t) => trainBox.replaceChildren(`${t.count} reviews saved${t.avgRating ? ` · average ★${t.avgRating}` : ''}  `, t.count ? h('a', { href: '/api/training/export', class: 'btn small' }, 'Export .jsonl') : null));

  const save = async () => {
    const models = {}; for (const [p] of PROVS) { models[p] = {}; for (const r of ['chat', 'vision', 'audio']) models[p][r] = mi[p][r].value; }
    S.settings = await api('/api/settings', { method: 'PUT', body: { models, instructions: instr.value, gmail: { address: gAddr.value, appPassword: gPass.value } } });
    renderKeyBadge();
  };
  dlg.append(h('div', { class: 'dlg' },
    h('header', {}, 'Settings', h('button', { class: 'btn small', onclick: () => dlg.close() }, '✕')),
    h('div', { class: 'body' },
      h('section', { class: 'panel' }, h('h4', {}, 'API keys'), h('div', { class: 'note' }, 'Keys are used one by one, top to bottom (any mix of NVIDIA, Hugging Face, OpenRouter). When one runs out, EDITH switches to the next and hands it the full context.'), keysBox,
        h('div', { class: 'f', style: { gridTemplateColumns: '1fr' } }, h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, h('div', { style: { flex: 1 } }, label), h('div', { style: { flex: 1 } }, provSel)), key,
          h('button', { class: 'btn primary', onclick: async () => { try { S.settings = await api('/api/keys', { method: 'POST', body: { label: label.value, key: key.value, provider: provSel.value } }); renderKeyBadge(); drawSettings(); toast('Key added'); } catch (e) { toast(e.message); } } }, 'Add key'))),
      h('section', { class: 'panel' }, h('h4', {}, 'Models (per provider)'), h('div', { class: 'note' }, 'When EDITH switches key, it also switches to that provider’s model. Suggestions appear as you type.'), modelBox),
      h('section', { class: 'panel' }, h('h4', {}, 'Gmail (for the browser agent)'), h('div', { class: 'note' }, 'Use a Google App Password (Account → Security → 2-Step Verification → App passwords). IMAP must be on in Gmail settings.'),
        h('div', { class: 'f' }, h('label', {}, 'Address', gAddr), h('label', {}, 'App password', gPass)),
        h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: async () => { try { await save(); await api('/api/gmail/test', { method: 'POST' }); toast('Gmail connected ✓'); } catch (e) { toast('Gmail: ' + e.message); } } }, 'Save & test'))),
      h('section', { class: 'panel' }, h('h4', {}, 'Standing instructions'), instr),
      h('section', { class: 'panel' }, h('h4', {}, 'Accounts the agent created'), accBox),
      h('section', { class: 'panel' }, h('h4', {}, 'Training data'), trainBox)),
    h('footer', {}, h('button', { class: 'btn', onclick: () => dlg.close() }, 'Close'), h('button', { class: 'btn primary', onclick: async () => { try { await save(); dlg.close(); toast('Settings saved'); } catch (e) { toast(e.message); } } }, 'Save'))));
}

/* ---------- wire up ---------- */
$('#newChat').onclick = newChat;
$('#openSettings').onclick = openSettings;
$('#keyBadge').onclick = openSettings;
$('#attachBtn').onclick = () => $('#fileInput').click();
$('#fileInput').onchange = (e) => { uploadFiles([...e.target.files]); e.target.value = ''; };
$('#mobileNav').onclick = (e) => { const b = e.target.closest('button'); if (b) setPane(b.dataset.pane); };
const input = $('#input');
input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(160, input.scrollHeight) + 'px'; });
input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer:coarse)').matches) { e.preventDefault(); $('#composer').requestSubmit(); } });
$('#composer').addEventListener('submit', (e) => { e.preventDefault(); const t = input.value; input.value = ''; input.style.height = 'auto'; send(t); });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer?.files?.length) uploadFiles([...e.dataTransfer.files]); });

boot().catch((e) => toast(e.message));
