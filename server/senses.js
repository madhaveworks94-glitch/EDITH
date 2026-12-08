// EDITH's senses: hear audio and see frames. Uses ffmpeg (must be installed) + a multimodal OpenRouter model.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ask, transcribeHF, modelFor } from './llm.js';
import { listKeys } from './keys.js';

const run = promisify(execFile);
const MAX_BUF = 1024 * 1024 * 64;

export async function hasFfmpeg() {
  try { await run('ffmpeg', ['-version']); await run('ffprobe', ['-version']); return true; } catch { return false; }
}

export async function probe(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', file], { maxBuffer: MAX_BUF });
  const j = JSON.parse(stdout || '{}');
  const streams = j.streams || [];
  const v = streams.find((s) => s.codec_type === 'video');
  return {
    duration: Number(j.format?.duration) || 0,
    hasAudio: streams.some((s) => s.codec_type === 'audio'),
    hasVideo: !!v,
    width: v?.width, height: v?.height,
  };
}

const fmt = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'edith-'));

/** Extract `count` evenly spaced frames (or 1 frame for an image). Returns [{t, dataUrl}] */
export async function extractFrames(file, kind, count = 6) {
  const dir = tmp();
  try {
    let times = [0];
    if (kind === 'video') {
      const { duration } = await probe(file);
      count = Math.max(1, Math.min(count, 16));
      times = Array.from({ length: count }, (_, i) => (duration * (i + 0.5)) / count);
    }
    const out = [];
    for (let i = 0; i < times.length; i++) {
      const jpg = path.join(dir, `f${i}.jpg`);
      const args = kind === 'video' ? ['-y', '-ss', String(times[i]), '-i', file] : ['-y', '-i', file];
      let buf;
      for (const w of [768, 576, 448, 320]) {
        await run('ffmpeg', [...args, '-frames:v', '1', '-vf', `scale='min(${w},iw)':-2`, '-q:v', '7', jpg], { maxBuffer: MAX_BUF });
        buf = fs.readFileSync(jpg);
        if (buf.length < 150 * 1024) break; // small enough for every provider
      }
      out.push({ t: times[i], dataUrl: 'data:image/jpeg;base64,' + buf.toString('base64') });
    }
    return out;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Look at a video/image asset. */
export async function seeAsset(asset, { count = 6, question = '' } = {}) {
  if (!['image', 'video'].includes(asset.kind)) throw new Error(`"${asset.name}" is ${asset.kind}; I can only see images and videos.`);
  const frames = await extractFrames(asset.path, asset.kind, count);
  return describeFrames(frames, question, asset.name);
}

export async function describeFrames(frames, question = '', label = 'media') {
  const content = [
    {
      type: 'text',
      text:
        `You are the eyes of a video director. These are ${frames.length} frame(s) from "${label}" with timestamps: ` +
        frames.map((f, i) => `#${i + 1}=${fmt(f.t)}`).join(', ') +
        `.\nFor each frame describe: subject, composition, dominant colors (hex-like), mood/lighting, on-screen text, and free areas where text could go. ` +
        `Then give 3 lines on overall visual style and how to use this in an edit.` +
        (question ? `\nSpecific question to answer: ${question}` : ''),
    },
    ...frames.map((f) => ({ type: 'image_url', image_url: { url: f.dataUrl } })),
  ];
  return ask({ role: 'vision', content });
}

export async function describeImageBuffer(buf, question = '') {
  return describeFrames([{ t: 0, dataUrl: 'data:image/jpeg;base64,' + buf.toString('base64') }], question, 'screenshot');
}

/**
 * Hear one audio chunk. Best: an audio-capable chat model on OpenRouter (full analysis).
 * Fallback: Whisper on Hugging Face (transcript only). NVIDIA chat models cannot take audio.
 */
async function hearChunk(buf, prompt) {
  const canChat = listKeys().some((k) => (k.provider || 'openrouter') === 'openrouter') && modelFor('openrouter', 'audio');
  const canWhisper = listKeys().some((k) => k.provider === 'huggingface') && modelFor('huggingface', 'audio');
  let chatError = null;
  if (canChat) {
    try {
      return await ask({ role: 'audio', providers: ['openrouter'], content: [{ type: 'text', text: prompt }, { type: 'input_audio', input_audio: { data: buf.toString('base64'), format: 'mp3' } }] });
    } catch (e) { chatError = e; if (!canWhisper) throw e; }
  }
  if (canWhisper) {
    const t = await transcribeHF(buf);
    return `(Transcript only, from Whisper. No music analysis available with your current providers.)\n${t || '[no speech detected]'}`;
  }
  throw chatError || new Error('Hearing needs an OpenRouter audio model, or a Hugging Face key with a Whisper model (Settings → Models → Hearing).');
}

/** Listen to an audio/video asset: transcript + music/mood analysis, in 5-minute chunks. */
export async function hearAsset(asset, { maxMinutes = 15, question = '' } = {}) {
  if (!['audio', 'video'].includes(asset.kind)) throw new Error(`"${asset.name}" is ${asset.kind}; I can only hear audio and video files.`);
  const info = await probe(asset.path);
  if (!info.hasAudio) return { note: 'This file has no audio track.', duration: info.duration };
  const dir = tmp();
  try {
    const CH = 300;
    await run('ffmpeg', ['-y', '-i', asset.path, '-vn', '-t', String(maxMinutes * 60), '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '48k', '-f', 'segment', '-segment_time', String(CH), path.join(dir, 'p%03d.mp3')], { maxBuffer: MAX_BUF });
    const parts = fs.readdirSync(dir).filter((f) => f.endsWith('.mp3')).sort();
    const results = [];
    for (let i = 0; i < parts.length; i++) {
      const buf = fs.readFileSync(path.join(dir, parts[i]));
      const prompt =
        `Listen carefully. This is part ${i + 1} of ${parts.length} of "${asset.name}"; it starts at ${fmt(i * CH)} (add that offset to timestamps).\n` +
        `Return: 1) transcript with [mm:ss] timestamps (original language), 2) speakers/tone/emotion, 3) music or sound effects (genre, tempo/BPM guess, energy changes, beat drops), ` +
        `4) best cut points / moments to sync visuals to. Be precise and compact.` + (question ? `\nAlso answer: ${question}` : '');
      const text = await hearChunk(buf, prompt);
      results.push(`--- part ${i + 1} (${fmt(i * CH)}) ---\n${text}`);
    }
    return { duration: info.duration, analysed_minutes: Math.min(maxMinutes, Math.ceil(info.duration / 60)), heard: results.join('\n') };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
