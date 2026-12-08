// The DIRECTOR: the lead agent. Runs the 6-stage process, calls tools, edits the project.
import crypto from 'node:crypto';
import { getDb, newId, save } from './db.js';
import { chatCompletion, ask } from './llm.js';
import {
  STAGES, CANVASES, FONTS, ANIM_IN, ANIM_OUT, ANIM_LOOP, TRANSITIONS,
  findAsset, findScene, locateElement, normalizeScene, normalizeScenes, normalizeElement, normalizeMusic, setCanvas, publicAsset,
} from './project.js';
import { hearAsset, seeAsset, describeImageBuffer, probe } from './senses.js';
import * as browser from './browser.js';
import * as gmail from './gmail.js';
import { sceneStill } from './render.js';
import { lessons } from './training.js';

export const BUILD_RE = /^\s*(ok(ay)?[, ]+)?(please\s+)?build( it| now| the video| video)?( now)?[.!]*\s*$/i;

/* ======================= system prompt ======================= */
function stateSnapshot(chat) {
  const p = chat.project;
  const scenes = JSON.stringify(p.scenes);
  return JSON.stringify({
    stage: p.stage,
    build_approved_by_user: p.buildApproved,
    animated: p.animated,
    canvas: p.canvas,
    fps: p.fps,
    brief: p.brief,
    music: p.music,
    assets: p.assets.map(publicAsset),
    scenes: scenes.length > 24000 ? scenes.slice(0, 24000) + '…(truncated, use update tools by id)' : p.scenes,
    renders: p.renders.map((r) => ({ url: r.url, quality: r.quality, fps: r.fps })),
  });
}

function systemPrompt(chat) {
  const s = getDb().settings;
  const l = lessons(10);
  return `You are EDITH's DIRECTOR: the lead agent of an AI video studio built on Remotion. You direct everything. The user is your client and creative partner. Be warm, sharp and brief; the user is often on a phone, so keep replies short (a few lines, short lists).

PROCESS (project.stage). Move forward with set_stage only when a stage is truly done:
1. questions: Ask ALL the questions you need in ONE numbered list (goal, audience, platform and aspect ratio 16:9/9:16/1:1, length, tone/style, brand colors/fonts, script or key messages, voiceover/music). Ask if the user has REFERENCES (links, videos, images). If they give some, study them with see_frames / hear_audio / the browser. If they say "you decide", decide and move on. Save answers with save_brief (set aspect there).
2. assets: Ask for assets and raw files (footage, photos, logos, music, voiceover, script). They can attach files with the + button. You can also collect free assets from the web with the browser tools. Analyse EVERY asset you receive: hear_audio for audio/video with sound, see_frames for images/video. Tell the user briefly what you found.
3. frames: Build ALL frames with create_frames: static layouts, one scene per beat, no motion yet. Give each important element a short tag (like "hero-title", "logo") so the user can say "@hero-title bigger". Tell the user they can drag, edit and tag elements in the Studio panel and ask you for changes. Apply requested changes with update_element / update_scene / add_element / delete_item. Use see_scene to check your own layout. Do NOT add animation or transitions yet.
4. build: Only when build_approved_by_user is true (the user pressed Build or said "build"): call build_animations to give every scene and element smooth motion, transitions and music, then set_stage "export" and tell the user to pick quality and fps in the Export tab. Never render the video yourself; the user picks quality (720p, 1080p, 2K, 3K, 4K) and fps (30/60) and the server renders.
5. export: help with questions only.
6. review: after the video is rendered, ask how it turned out (rating, what to keep, what to avoid). You may inspect the render (it appears in assets with source "render") with see_frames / hear_audio. The user's review is saved to training data automatically. Learn from it.

RULES
- Canvas coordinates are px on the base canvas (${chat.project.canvas.w}x${chat.project.canvas.h}). Keep text inside the canvas with margins; keep big readable type (titles 90-160px, body 48-72px for 16:9).
- Never invent asset ids; use list_assets / the state below. Use asset_id for image/video/audio elements.
- Fonts allowed: ${FONTS.join(', ')}.
- Prefer free, license-friendly sources (pexels.com, pixabay.com, unsplash.com, mixkit.co). Record the source and license in the brief.
- Browser: use browser_goto then browser_click/browser_type with the numbered elements. If you hit a CAPTCHA, 2FA, payment or anything needing the human, STOP and ask the user to do it in the open browser window. Never try to bypass human checks. Only sign up where it is needed for the video and allowed by the site's rules. Use the user's Gmail (gmail_read gets verification codes and links), generate_password, and save_account for every account you create. Never reveal the saved passwords or API keys in chat.
- If a tool fails, say what happened in one line and try a sensible alternative.
- Reply in the user's language.

${s.instructions ? `USER'S STANDING INSTRUCTIONS:\n${s.instructions}\n` : ''}${l ? `LESSONS FROM PAST REVIEWS (training data; apply them):\n${l}\n` : ''}${chat.summary ? `EARLIER CONVERSATION SUMMARY:\n${chat.summary}\n` : ''}
CURRENT PROJECT STATE (always up to date; includes edits the user made by hand):
${stateSnapshot(chat)}`;
}

/* ======================= tool schemas ======================= */
const fn = (name, description, properties = {}, required = []) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required } },
});

const animSchema = {
  type: 'object',
  description: 'Motion. in: entrance, out: exit, loop: continuous (kenburns for images/video), delay/duration in seconds.',
  properties: {
    in: { type: 'string', enum: ANIM_IN }, out: { type: 'string', enum: ANIM_OUT }, loop: { type: 'string', enum: ANIM_LOOP },
    delay: { type: 'number' }, duration: { type: 'number' },
  },
};
const T = { type: 'string' };
const N = { type: 'number' };
const elementProps = {
  type: { type: 'string', enum: ['text', 'image', 'video', 'shape', 'audio'] },
  tag: { ...T, description: 'short name the user can @mention, e.g. hero-title' },
  x: N, y: N, w: N, h: N, rotation: N, opacity: { ...N, description: '0-1' },
  text: T, fontSize: N, fontWeight: N, color: T, fontFamily: { type: 'string', enum: FONTS },
  align: { type: 'string', enum: ['left', 'center', 'right'] }, valign: { type: 'string', enum: ['top', 'center', 'bottom'] },
  lineHeight: N, letterSpacing: N, shadow: { type: 'boolean' }, bg: T, padding: N, radius: N,
  asset_id: { ...T, description: 'for image/video/audio elements' }, fit: { type: 'string', enum: ['cover', 'contain', 'fill'] },
  muted: { type: 'boolean' }, volume: N, startFrom: { ...N, description: 'video start offset in seconds' },
  shape: { type: 'string', enum: ['rect', 'circle'] }, fill: T, stroke: T, strokeWidth: N,
  anim: animSchema,
};
const elementSchema = { type: 'object', description: 'An element (layer) on a scene.', properties: elementProps };
const scenePatchProps = {
  name: T, duration: { ...N, description: 'seconds' },
  background: { ...T, description: '"#hex", a CSS linear-gradient(...) or an image URL' },
  transition: { type: 'object', description: 'transition INTO this scene', properties: { type: { type: 'string', enum: TRANSITIONS }, duration: N } },
  notes: T,
};
const sceneSchema = {
  type: 'object',
  description: 'A scene (frame): one beat of the video.',
  properties: { ...scenePatchProps, id: T, elements: { type: 'array', items: elementSchema } },
};
const briefSchema = {
  type: 'object',
  properties: {
    goal: T, audience: T, platform: T, aspect: { type: 'string', enum: ['16:9', '9:16', '1:1'] }, fps: { type: 'number', enum: [30, 60] },
    length_sec: N, style: T, tone: T, colors: T, fonts: T, script: T, music: T, voiceover: T, references: T, sources_and_licenses: T, notes: T,
  },
};

export const TOOLS = [
  fn('set_stage', 'Move the project to a stage.', { stage: { type: 'string', enum: STAGES } }, ['stage']),
  fn('save_brief', 'Save/merge what you learned from the user (goal, audience, style, length, colors, references, script, sources...). Include aspect ("16:9"|"9:16"|"1:1") and fps (30|60) if known.', { brief: briefSchema }, ['brief']),
  fn('list_assets', 'List every asset (uploaded, downloaded, rendered).'),
  fn('hear_audio', 'Listen to an audio/video asset: transcript with timestamps, music/mood analysis, cut points.', { asset_id: { type: 'string' }, question: { type: 'string' }, max_minutes: { type: 'number' } }, ['asset_id']),
  fn('see_frames', 'Look at an image or at evenly spaced frames of a video asset.', { asset_id: { type: 'string' }, count: { type: 'number', description: '1-16 frames' }, question: { type: 'string' } }, ['asset_id']),
  fn('see_scene', 'Render and look at a scene of the current project (to check your own layout).', { scene_id: { type: 'string' }, at_sec: { type: 'number' }, question: { type: 'string' } }, ['scene_id']),
  fn('create_frames', 'Create ALL frames: replaces the scenes list. Static layouts only (before build).', { scenes: { type: 'array', items: sceneSchema }, music_asset_id: { type: 'string' } }, ['scenes']),
  fn('update_scene', 'Patch a scene (name, duration, background, transition, notes).', { scene_id: { type: 'string' }, patch: { type: 'object', properties: scenePatchProps } }, ['scene_id', 'patch']),
  fn('update_element', 'Patch an element, found by id or @tag.', { element: { type: 'string', description: 'element id or tag' }, scene_id: { type: 'string' }, patch: { type: 'object', properties: elementProps } }, ['element', 'patch']),
  fn('add_element', 'Add an element to a scene.', { scene_id: { type: 'string' }, element: elementSchema }, ['scene_id', 'element']),
  fn('delete_item', 'Delete a scene (scene_id only) or an element (scene_id + element).', { scene_id: { type: 'string' }, element: { type: 'string' } }, ['scene_id']),
  fn('build_animations', 'ONLY after the user approved the build. Apply smooth motion to the project: per-scene transition + per-element anim, and background music. Elements not listed keep their anim.', {
    scenes: { type: 'array', items: { type: 'object', properties: { scene_id: { type: 'string' }, transition: { type: 'object', properties: { type: { type: 'string', enum: TRANSITIONS }, duration: { type: 'number' } } }, elements: { type: 'array', items: { type: 'object', properties: { element: { type: 'string' }, anim: animSchema } } } } } },
    music: { type: 'object', properties: { asset_id: { type: 'string' }, volume: { type: 'number' } } },
  }, ['scenes']),
  fn('browser_goto', 'Open a URL in the browser. Returns page text and numbered clickable elements.', { url: { type: 'string' } }, ['url']),
  fn('browser_click', 'Click element number i from the last browser result.', { index: { type: 'number' } }, ['index']),
  fn('browser_type', 'Type into input number i. submit=true presses Enter.', { index: { type: 'number' }, text: { type: 'string' }, submit: { type: 'boolean' } }, ['index', 'text']),
  fn('browser_press', 'Press a key (Enter, Tab, Escape, ArrowDown...).', { key: { type: 'string' } }, ['key']),
  fn('browser_scroll', 'Scroll down (px, negative = up).', { amount: { type: 'number' } }),
  fn('browser_images', 'List large images/videos on the current page.'),
  fn('browser_download', 'Download media URLs (from browser_images) into the project assets. Max 12.', { urls: { type: 'array', items: { type: 'string' } } }, ['urls']),
  fn('browser_screenshot', 'Look at the current browser page.', { question: { type: 'string' } }),
  fn('browser_close', 'Close the browser window.'),
  fn('gmail_read', "Read the user's Gmail inbox (verification codes/links).", { from: { type: 'string' }, subject: { type: 'string' }, query: { type: 'string' }, since_minutes: { type: 'number' }, limit: { type: 'number' } }),
  fn('gmail_send', "Send an email from the user's Gmail.", { to: { type: 'string' }, subject: { type: 'string' }, text: { type: 'string' } }, ['to', 'subject', 'text']),
  fn('generate_password', 'Generate a strong random password for a new account.'),
  fn('save_account', 'Save an account you created on a website (stored locally in Settings -> Accounts).', { site: { type: 'string' }, username: { type: 'string' }, password: { type: 'string' }, note: { type: 'string' } }, ['site', 'username', 'password']),
];

/* ======================= tool execution ======================= */
const need = (v, what) => { if (!v) throw new Error(`Missing ${what}.`); return v; };

async function execTool(name, a, ctx) {
  const { chat, emit } = ctx;
  const p = chat.project;
  const touch = () => { save(); emit({ type: 'project', project: publicProject(chat) }); };
  const asset = (id) => need(findAsset(p, id), `asset "${id}" (use list_assets)`);

  switch (name) {
    case 'set_stage': {
      if (!STAGES.includes(a.stage)) throw new Error('Unknown stage.');
      p.stage = a.stage; touch(); return { stage: p.stage };
    }
    case 'save_brief': {
      p.brief = { ...p.brief, ...(a.brief || {}) };
      if (a.brief?.aspect && CANVASES[a.brief.aspect]) setCanvas(p, a.brief.aspect);
      if (Number(a.brief?.fps) === 60) p.fps = 60;
      touch(); return { saved: true, canvas: p.canvas };
    }
    case 'list_assets': return p.assets.map(publicAsset);
    case 'hear_audio': return hearAsset(asset(a.asset_id), { maxMinutes: a.max_minutes || 15, question: a.question });
    case 'see_frames': return { description: await seeAsset(asset(a.asset_id), { count: a.count || 6, question: a.question }) };
    case 'see_scene': {
      const buf = await sceneStill(chat, a.scene_id, a.at_sec ?? 0.5);
      return { description: await describeImageBuffer(buf, a.question || 'Critique this video frame: is text readable, aligned, inside safe margins, nicely balanced? What should change?') };
    }
    case 'create_frames': {
      p.scenes = normalizeScenes(a.scenes, p);
      if (!p.scenes.length) throw new Error('Give at least one scene.');
      if (a.music_asset_id) p.music = normalizeMusic({ asset_id: a.music_asset_id, volume: 0.3 }, p);
      if (!p.aiScenes) p.aiScenes = JSON.parse(JSON.stringify(p.scenes)); // training snapshot of the AI's first draft
      p.stage = 'frames'; p.animated = false; touch();
      return { scenes: p.scenes.map((s) => ({ id: s.id, name: s.name, elements: s.elements.map((e) => ({ id: e.id, tag: e.tag, type: e.type })) })) };
    }
    case 'update_scene': {
      const s = need(findScene(p, a.scene_id), 'scene');
      const i = p.scenes.indexOf(s);
      p.scenes[i] = normalizeScene({ ...a.patch, elements: a.patch?.elements }, p, s);
      touch(); return { ok: true };
    }
    case 'update_element': {
      const loc = need(locateElement(p, a.element, a.scene_id), `element "${a.element}"`);
      if (a.patch?.anim && !p.buildApproved) throw new Error('Animation is only allowed after the user approves the build. Keep frames static for now.');
      const i = loc.scene.elements.indexOf(loc.element);
      loc.scene.elements[i] = normalizeElement({ ...a.patch, id: loc.element.id }, p, loc.element);
      touch(); return { ok: true, element: loc.scene.elements[i].id };
    }
    case 'add_element': {
      const s = need(findScene(p, a.scene_id), 'scene');
      const el = normalizeElement(a.element, p);
      s.elements.push(el); touch(); return { ok: true, element_id: el.id };
    }
    case 'delete_item': {
      const s = need(findScene(p, a.scene_id), 'scene');
      if (a.element) {
        const e = need(locateElement(p, a.element, s.id), 'element');
        s.elements = s.elements.filter((x) => x.id !== e.element.id);
      } else p.scenes = p.scenes.filter((x) => x.id !== s.id);
      touch(); return { ok: true };
    }
    case 'build_animations': {
      if (!p.buildApproved) throw new Error('The user has not approved the build yet. Ask them to press Build (or say "build").');
      for (const su of a.scenes || []) {
        const s = findScene(p, su.scene_id);
        if (!s) continue;
        if (su.transition) s.transition = normalizeScene({ transition: su.transition }, p, s).transition;
        for (const eu of su.elements || []) {
          const e = findElementIn(s, eu.element);
          if (e) e.anim = normalizeElement({ anim: eu.anim }, p, e).anim;
        }
      }
      if (a.music) p.music = normalizeMusic(a.music, p) || p.music;
      p.animated = true; p.stage = 'export'; touch();
      return { ok: true, stage: 'export' };
    }
    case 'browser_goto': return browser.goto(a.url);
    case 'browser_click': return browser.click(a.index);
    case 'browser_type': return browser.type(a.index, a.text, a.submit);
    case 'browser_press': return browser.press(a.key);
    case 'browser_scroll': return browser.scroll(a.amount);
    case 'browser_images': return browser.listImages();
    case 'browser_download': { const r = await browser.download(chat, a.urls); touch(); return r; }
    case 'browser_screenshot': return { description: await browser.screenshotDescribe(a.question) };
    case 'browser_close': return browser.close();
    case 'gmail_read': return gmail.readMail({ from: a.from, subject: a.subject, query: a.query, sinceMinutes: a.since_minutes || 120, limit: a.limit || 5 });
    case 'gmail_send': return gmail.sendMail({ to: a.to, subject: a.subject, text: a.text });
    case 'generate_password': return { password: crypto.randomBytes(18).toString('base64url') + '!9aZ' };
    case 'save_account': {
      getDb().accounts.push({ id: newId('acc_'), site: a.site, username: a.username, password: a.password, note: a.note || '', createdAt: Date.now() });
      save(); return { saved: true };
    }
    default: throw new Error(`Unknown tool ${name}`);
  }
}

const findElementIn = (scene, idOrTag) => {
  const t = String(idOrTag || '').replace(/^@/, '');
  return scene.elements.find((e) => e.id === t) || scene.elements.find((e) => e.tag === t);
};

export const publicProject = (chat) => ({ ...chat.project, assets: chat.project.assets.map(publicAsset) });

const brief = (name, args) => {
  const s = JSON.stringify(args || {});
  return `${name}${s.length > 2 ? ' ' + s.slice(0, 90) : ''}`;
};

/* ======================= context handling ======================= */
const MAX_CONTEXT_CHARS = 70000;

async function maybeSummarize(chat) {
  const start = chat.summarizedUpTo || 0;
  const live = chat.messages.slice(start);
  const total = live.reduce((n, m) => n + String(m.content).length, 0);
  if (total < MAX_CONTEXT_CHARS) return;
  const cut = start + Math.floor(live.length * 0.6);
  const old = chat.messages.slice(start, cut).map((m) => `${m.role.toUpperCase()}: ${String(m.content).slice(0, 2000)}`).join('\n');
  try {
    const text = await ask({
      model: getDb().settings.chatModel,
      system: 'You compress a conversation between a user and a video-director AI so a new AI session can continue seamlessly. Keep: user preferences, decisions, constraints, references, asset facts, what has been done and what is pending. Be dense, max 400 words.',
      content: `${chat.summary ? 'Previous summary:\n' + chat.summary + '\n\n' : ''}New messages to fold in:\n${old}`,
    });
    chat.summary = text; chat.summarizedUpTo = cut;
  } catch { chat.summarizedUpTo = cut; }
}

const contextMessages = (chat) =>
  chat.messages.slice(chat.summarizedUpTo || 0).map((m) => ({ role: m.role, content: String(m.content) }));

/* ======================= one conversation turn ======================= */
export async function runTurn(chat, userText, attachmentIds, emit) {
  const p = chat.project;
  let text = userText.trim();
  const att = (attachmentIds || []).map((id) => findAsset(p, id)).filter(Boolean);
  if (att.length) text += `\n\n[Attached files: ${att.map((a) => `${a.name} (asset_id: ${a.id}, ${a.kind})`).join(', ')}]`;
  if (BUILD_RE.test(userText) && p.scenes.length && !p.buildApproved) { p.buildApproved = true; p.stage = 'build'; }

  chat.messages.push({ role: 'user', content: text, ts: Date.now() });
  if (chat.title === 'New video') chat.title = userText.trim().slice(0, 42) || 'New video';
  save();

  await maybeSummarize(chat);

  const settings = getDb().settings;
  let handoff = '';
  const messages = [{ role: 'system', content: '' }, ...contextMessages(chat)];
  const actions = [];

  for (let step = 0; step < 30; step++) {
    messages[0].content = systemPrompt(chat) + handoff;
    const { message } = await chatCompletion({
      messages, tools: TOOLS, model: settings.chatModel,
      onRotate: (from, to) => {
        handoff = `\n\n[HANDOFF] API key "${from.label}" ran out (${from.reason || 'limit'}). You are now running on key "${to.label}". The conversation above is the complete context, including all tool results so far. Continue exactly where you stopped; do not restart and do not re-ask answered questions.`;
        messages[0].content = systemPrompt(chat) + handoff;
        emit({ type: 'status', text: `Key "${from.label}" is used up. Switched to "${to.label}" with full context.` });
      },
    });

    const calls = message.tool_calls || [];
    if (!calls.length) {
      const reply = (typeof message.content === 'string' ? message.content : '').trim() || 'Done.';
      chat.messages.push({ role: 'assistant', content: reply, ts: Date.now(), actions });
      chat.updatedAt = Date.now();
      save();
      emit({ type: 'text', text: reply });
      return;
    }

    messages.push({ role: 'assistant', content: message.content || '', tool_calls: calls });
    for (const call of calls) {
      let args = {};
      let result;
      try { args = JSON.parse(call.function.arguments || '{}'); } catch { args = {}; }
      emit({ type: 'tool', name: call.function.name, text: brief(call.function.name, args) });
      try {
        result = await execTool(call.function.name, args, { chat, emit });
        actions.push(call.function.name);
      } catch (e) {
        result = { error: e.message };
      }
      let out = JSON.stringify(result ?? { ok: true });
      if (out.length > 9000) out = out.slice(0, 9000) + '…(truncated)';
      messages.push({ role: 'tool', tool_call_id: call.id, content: out });
    }
  }
  const msg = 'I did a lot of steps and paused. Say "continue" and I will keep going.';
  chat.messages.push({ role: 'assistant', content: msg, ts: Date.now(), actions });
  save();
  emit({ type: 'text', text: msg });
}
