// Browser agent (Playwright). A real, visible Chromium window with its own saved profile
// (logins persist in data/browser-profile). Used to collect assets and fill sign-up forms.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { BROWSER_PROFILE, BROWSER_HEADLESS } from './config.js';
import { addAsset } from './project.js';
import { describeImageBuffer } from './senses.js';

let ctx = null;
let page = null;

async function getPage() {
  if (!ctx) {
    ctx = await chromium.launchPersistentContext(BROWSER_PROFILE, {
      headless: BROWSER_HEADLESS,
      viewport: { width: 1280, height: 800 },
    });
    ctx.on('close', () => { ctx = null; page = null; });
  }
  if (!page || page.isClosed()) page = ctx.pages()[0] || (await ctx.newPage());
  return page;
}

async function snapshot() {
  const p = await getPage();
  await p.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
  await p.waitForTimeout(800);
  const info = await p.evaluate(() => {
    const vis = (e) => {
      const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    };
    document.querySelectorAll('[data-edith]').forEach((e) => e.removeAttribute('data-edith'));
    const els = [...document.querySelectorAll('a[href],button,input,textarea,select,[role=button],[role=link],[role=checkbox],[onclick]')].filter(vis).slice(0, 80);
    els.forEach((e, i) => e.setAttribute('data-edith', i));
    return {
      title: document.title,
      url: location.href,
      text: (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').slice(0, 3500),
      elements: els.map((e, i) => ({
        i, tag: e.tagName.toLowerCase(), type: e.type || undefined,
        text: (e.innerText || e.value || e.placeholder || e.getAttribute('aria-label') || e.title || '').trim().slice(0, 80),
        href: e.tagName === 'A' ? e.href.slice(0, 150) : undefined,
      })),
    };
  });
  if (/captcha|verify you are human|are you a robot|cf-challenge|just a moment/i.test(info.text + info.title)) {
    info.warning = 'A human check (CAPTCHA) seems to be on this page. Do NOT try to bypass it: ask the user to solve it in the open browser window, then continue when they say so.';
  }
  return info;
}

function ensureHttp(url) {
  const u = new URL(url);
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only http(s) links are allowed.');
  return u.toString();
}

export async function goto(url) {
  const p = await getPage();
  await p.goto(ensureHttp(url), { waitUntil: 'domcontentloaded', timeout: 30000 });
  return snapshot();
}

export async function click(index) {
  const p = await getPage();
  await p.click(`[data-edith="${Number(index)}"]`, { timeout: 8000 });
  return snapshot();
}

export async function type(index, text, submit = false) {
  const p = await getPage();
  const sel = `[data-edith="${Number(index)}"]`;
  await p.fill(sel, String(text), { timeout: 8000 });
  if (submit) await p.press(sel, 'Enter');
  return snapshot();
}

export async function press(key) {
  const p = await getPage();
  await p.keyboard.press(String(key));
  return snapshot();
}

export async function scroll(amount = 800) {
  const p = await getPage();
  await p.mouse.wheel(0, Number(amount) || 800);
  return snapshot();
}

export async function listImages() {
  const p = await getPage();
  return p.evaluate(() => {
    const out = [];
    document.querySelectorAll('img').forEach((im) => {
      if (im.naturalWidth >= 300 && im.naturalHeight >= 200) out.push({ kind: 'image', url: im.currentSrc || im.src, w: im.naturalWidth, h: im.naturalHeight, alt: (im.alt || '').slice(0, 80) });
    });
    document.querySelectorAll('video').forEach((v) => {
      const u = v.currentSrc || v.src || v.querySelector('source')?.src;
      if (u && !u.startsWith('blob:')) out.push({ kind: 'video', url: u, w: v.videoWidth, h: v.videoHeight });
    });
    const og = document.querySelector('meta[property="og:image"]')?.content;
    if (og) out.push({ kind: 'image', url: og, alt: 'og:image' });
    return out.slice(0, 40);
  });
}

export async function download(chat, urls, nameHint = 'web') {
  const p = await getPage();
  const referer = p.url();
  const saved = [];
  for (const [i, raw] of (urls || []).slice(0, 12).entries()) {
    try {
      const url = ensureHttp(raw);
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 EDITH', Referer: referer } });
      if (!res.ok) { saved.push({ url, error: `HTTP ${res.status}` }); continue; }
      const mime = (res.headers.get('content-type') || '').split(';')[0];
      if (!/^(image|video|audio)\//.test(mime)) { saved.push({ url, error: `Not media (${mime})` }); continue; }
      const len = Number(res.headers.get('content-length') || 0);
      if (len > 300 * 1024 * 1024) { saved.push({ url, error: 'File too large' }); continue; }
      const buffer = Buffer.from(await res.arrayBuffer());
      const ext = mime.split('/')[1].split('+')[0].replace('jpeg', 'jpg');
      const base = path.basename(new URL(url).pathname).replace(/\.[a-z0-9]{2,4}$/i, '') || `${nameHint}-${i + 1}`;
      const asset = addAsset(chat, { name: `${base}.${ext}`, buffer, mime, source: `web:${new URL(url).hostname}` });
      saved.push({ asset_id: asset.id, name: asset.name, kind: asset.kind, from: url });
    } catch (e) {
      saved.push({ url: raw, error: e.message });
    }
  }
  return saved;
}

export async function screenshotDescribe(question) {
  const p = await getPage();
  const buf = await p.screenshot({ type: 'jpeg', quality: 60 });
  return describeImageBuffer(buf, question || 'Describe the page: what is on it, which buttons/forms are visible, any errors or CAPTCHA.');
}

export async function close() {
  if (ctx) await ctx.close().catch(() => {});
  ctx = null; page = null;
  return { closed: true };
}
