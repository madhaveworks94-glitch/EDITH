// Remotion backend: bundles the composition in /src and renders MP4 files / preview stills.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as bundler from '@remotion/bundler';
import * as rendererNs from '@remotion/renderer';
import { ROOT, RENDERS_DIR, BASE_URL } from './config.js';
import { newId } from './db.js';
import { sceneStarts } from './timeline.js';

const R = { ...rendererNs, ...(rendererNs.default || {}) };
const B = { ...bundler, ...(bundler.default || {}) };

/** short side of the output (the canvas is scaled by this) */
export const QUALITIES = {
  '720p': { label: '720p HD', short: 720 },
  '1080p': { label: '1080p Full HD', short: 1080 },
  '1440p': { label: '1440p (2K)', short: 1440 },
  '3k': { label: '3K (2880x1620)', short: 1620 },
  '4k': { label: '4K (3840x2160)', short: 2160 },
};

let bundlePromise = null;
function getBundle() {
  if (!bundlePromise) {
    bundlePromise = B.bundle({ entryPoint: path.join(ROOT, 'src', 'index.ts') }).catch((e) => { bundlePromise = null; throw e; });
  }
  return bundlePromise;
}

export function outputSize(canvas, quality) {
  const q = QUALITIES[quality] || QUALITIES['1080p'];
  const short = Math.min(canvas.w, canvas.h);
  const s = q.short / short;
  const even = (n) => Math.round(n / 2) * 2;
  return { width: even(canvas.w * s), height: even(canvas.h * s) };
}

function inputPropsFor(project, fps, size) {
  const music = project.music?.src ? { src: project.music.src, volume: project.music.volume ?? 0.3 } : null;
  return {
    scenes: project.scenes,
    fps,
    canvasW: project.canvas.w,
    canvasH: project.canvas.h,
    width: size.width,
    height: size.height,
    baseUrl: BASE_URL,
    music,
  };
}

function registerRenderAsset(chat, file, location) {
  // point an asset record at the rendered file (no copy) so hear_audio / see_frames can inspect it
  chat.project.assets.push({
    id: newId('a_'), name: file, kind: 'video', mime: 'video/mp4', source: 'render',
    url: `/renders/${file}`, path: location, size: fs.statSync(location).size, addedAt: Date.now(),
  });
}

/* ---------------- jobs ---------------- */
const jobs = new Map();
export const getJob = (id) => jobs.get(id) || null;

export function startRender(chat, { quality = '1080p', fps = 30 }) {
  const project = chat.project;
  if (!project.scenes.length) throw new Error('There are no frames to render yet.');
  fps = Number(fps) === 60 ? 60 : 30;
  const id = newId('job_');
  const job = { id, chatId: chat.id, status: 'preparing', progress: 0, quality, fps, url: null, error: null };
  jobs.set(id, job);

  (async () => {
    try {
      if (typeof R.ensureBrowser === 'function') await R.ensureBrowser();
      job.status = 'bundling';
      const serveUrl = await getBundle();
      const size = outputSize(project.canvas, quality);
      const inputProps = inputPropsFor(project, fps, size);
      const composition = await R.selectComposition({ serveUrl, id: 'Edith', inputProps });
      const file = `${chat.id}-${Date.now()}-${quality}-${fps}fps.mp4`;
      const outputLocation = path.join(RENDERS_DIR, file);
      job.status = 'rendering';
      await R.renderMedia({
        composition, serveUrl, inputProps, outputLocation,
        codec: 'h264',
        onProgress: ({ progress }) => { job.progress = Math.round(progress * 1000) / 10; },
      });
      job.status = 'done';
      job.progress = 100;
      job.url = `/renders/${file}`;
      project.renders.push({ file, url: job.url, quality, fps, width: size.width, height: size.height, at: Date.now() });
      // register the result as an asset so the Director can watch/listen to its own work
      registerRenderAsset(chat, file, outputLocation);
    } catch (e) {
      job.status = 'error';
      job.error = e.message;
    }
  })();
  return job;
}

/** Render one preview frame of a scene (so the Director can look at its own layout). Returns a JPEG buffer. */
export async function sceneStill(chat, sceneId, atSec = 0.5) {
  const project = chat.project;
  const idx = project.scenes.findIndex((s) => s.id === sceneId);
  if (idx < 0) throw new Error('Unknown scene id.');
  if (typeof R.ensureBrowser === 'function') await R.ensureBrowser();
  const serveUrl = await getBundle();
  const fps = 30;
  const size = outputSize(project.canvas, '720p');
  const inputProps = inputPropsFor(project, fps, size);
  const composition = await R.selectComposition({ serveUrl, id: 'Edith', inputProps });
  const starts = sceneStarts(project.scenes, fps);
  const frame = Math.min(composition.durationInFrames - 1, starts[idx] + Math.round(Math.max(0, atSec) * fps));
  const out = path.join(os.tmpdir(), `edith-still-${newId()}.jpg`);
  await R.renderStill({ composition, serveUrl, output: out, frame, inputProps, imageFormat: 'jpeg', jpegQuality: 80 });
  const buf = fs.readFileSync(out);
  fs.unlinkSync(out);
  return buf;
}
