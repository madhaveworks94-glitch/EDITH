import React from 'react';
import { AbsoluteFill, Audio, Easing, Img, OffthreadVideo, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import { TransitionSeries, linearTiming } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { slide } from '@remotion/transitions/slide';
import { wipe } from '@remotion/transitions/wipe';
import { flip } from '@remotion/transitions/flip';
import type { El, Props, Scene } from './types';
import { sceneFrames, transitionFrames } from './timeline';
import { FONT_STACK } from './fonts';

type UrlFn = (s?: string) => string;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const smooth = Easing.bezier(0.22, 1, 0.36, 1);

function presentation(type: string) {
  switch (type) {
    case 'slide': return slide({ direction: 'from-right' }) as any;
    case 'wipe': return wipe({ direction: 'from-left' }) as any;
    case 'flip': return flip() as any;
    default: return fade() as any;
  }
}

/** All motion math for one element at the current frame. */
function motion(el: El, frame: number, fps: number, total: number) {
  const a = el.anim || {};
  let opacity = el.opacity ?? 1;
  let tx = 0, ty = 0, sc = 1, blur = 0, reveal = 1, kb = 1;

  const delay = Math.round((a.delay || 0) * fps);
  const dur = Math.max(1, Math.round((a.duration || 0.6) * fps));

  if (a.in && a.in !== 'none') {
    const t = interpolate(frame, [delay, delay + dur], [0, 1], {
      extrapolateLeft: 'clamp', extrapolateRight: 'clamp',
      easing: a.in === 'pop' ? Easing.out(Easing.back(1.8)) : smooth,
    });
    const o = clamp01(t);
    switch (a.in) {
      case 'fade': opacity *= o; break;
      case 'slide-up': ty += (1 - t) * 140; opacity *= o; break;
      case 'slide-down': ty -= (1 - t) * 140; opacity *= o; break;
      case 'slide-left': tx += (1 - t) * 240; opacity *= o; break;
      case 'slide-right': tx -= (1 - t) * 240; opacity *= o; break;
      case 'zoom-in': sc *= 0.7 + 0.3 * t; opacity *= o; break;
      case 'pop': sc *= Math.max(0, t); opacity *= clamp01(t * 3); break;
      case 'blur-in': blur = (1 - o) * 24; opacity *= o; break;
      case 'typewriter': reveal = o; break;
    }
  }

  if (a.out && a.out !== 'none') {
    const od = Math.min(dur, Math.round(fps * 0.6));
    const t = interpolate(frame, [total - od, total], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.in(Easing.cubic) });
    switch (a.out) {
      case 'fade': opacity *= 1 - t; break;
      case 'slide-up': ty -= t * 140; opacity *= 1 - t; break;
      case 'slide-down': ty += t * 140; opacity *= 1 - t; break;
      case 'slide-left': tx -= t * 240; opacity *= 1 - t; break;
      case 'slide-right': tx += t * 240; opacity *= 1 - t; break;
      case 'zoom-out': sc *= 1 - 0.25 * t; opacity *= 1 - t; break;
    }
  }

  const sec = frame / fps;
  if (a.loop === 'float') ty += Math.sin(sec * Math.PI * 2 * 0.35) * 14;
  if (a.loop === 'pulse') sc *= 1 + 0.04 * Math.sin(sec * Math.PI * 2 * 0.6);
  if (a.loop === 'kenburns') kb = 1 + 0.12 * (frame / Math.max(1, total));

  return { opacity: clamp01(opacity), tx, ty, sc, blur, reveal, kb };
}

const FLEX = { left: 'flex-start', center: 'center', right: 'flex-end', top: 'flex-start', bottom: 'flex-end' } as const;

const ElementView: React.FC<{ el: El; url: UrlFn; total: number }> = ({ el, url, total }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  if (el.type === 'audio') return el.src ? <Audio src={url(el.src)} volume={el.volume ?? 1} /> : null;

  const m = motion(el, frame, fps, total);
  const box: React.CSSProperties = {
    position: 'absolute',
    left: el.x, top: el.y, width: el.w, height: el.h,
    opacity: m.opacity,
    transform: `translate(${m.tx}px, ${m.ty}px) rotate(${el.rotation || 0}deg) scale(${m.sc})`,
    filter: m.blur ? `blur(${m.blur}px)` : undefined,
  };

  if (el.type === 'text') {
    const full = el.text || '';
    const shown = m.reveal < 1 ? full.slice(0, Math.ceil(full.length * m.reveal)) : full;
    return (
      <div style={box}>
        <div style={{
          width: '100%', height: '100%', boxSizing: 'border-box', display: 'flex',
          alignItems: FLEX[el.valign || 'center'], justifyContent: FLEX[el.align || 'center'],
          textAlign: el.align || 'center', whiteSpace: 'pre-wrap',
          fontFamily: FONT_STACK[el.fontFamily || 'Inter'] || FONT_STACK.Inter,
          fontSize: el.fontSize, fontWeight: el.fontWeight, color: el.color,
          lineHeight: el.lineHeight, letterSpacing: el.letterSpacing,
          textShadow: el.shadow ? '0 6px 30px rgba(0,0,0,0.45)' : undefined,
          background: el.bg || undefined, padding: el.padding || 0, borderRadius: el.radius || 0,
        }}>{shown}</div>
      </div>
    );
  }

  if (el.type === 'shape') {
    return (
      <div style={{
        ...box, background: el.fill, boxSizing: 'border-box',
        borderRadius: el.shape === 'circle' ? '50%' : el.radius || 0,
        border: el.stroke && el.strokeWidth ? `${el.strokeWidth}px solid ${el.stroke}` : undefined,
      }} />
    );
  }

  // image / video
  const media: React.CSSProperties = { width: '100%', height: '100%', objectFit: el.fit || 'cover', transform: `scale(${m.kb})`, transformOrigin: '50% 50%' };
  return (
    <div style={{ ...box, overflow: 'hidden', borderRadius: el.radius || 0 }}>
      {el.type === 'image' && el.src && <Img src={url(el.src)} style={media} />}
      {el.type === 'video' && el.src && (
        <OffthreadVideo src={url(el.src)} muted={!!el.muted} volume={el.volume ?? 1} startFrom={Math.round((el.startFrom || 0) * fps)} style={media} />
      )}
    </div>
  );
};

const SceneView: React.FC<{ scene: Scene; url: UrlFn; total: number }> = ({ scene, url, total }) => {
  const bg = scene.background;
  return (
    <AbsoluteFill>
      {bg.type === 'image' ? (
        <AbsoluteFill><Img src={url(bg.value)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /></AbsoluteFill>
      ) : (
        <AbsoluteFill style={{ background: bg.value }} />
      )}
      {scene.elements.map((el) => <ElementView key={el.id} el={el} url={url} total={total} />)}
    </AbsoluteFill>
  );
};

export const Main: React.FC<Props> = ({ scenes, canvasW, canvasH, baseUrl, music }) => {
  const { fps, width } = useVideoConfig();
  const scale = width / canvasW;
  const url: UrlFn = (s) => (!s ? '' : /^https?:/.test(s) ? s : baseUrl + s);

  if (!scenes || !scenes.length) return <AbsoluteFill style={{ background: '#0b0b12' }} />;

  const items: React.ReactNode[] = [];
  scenes.forEach((s, i) => {
    const tf = transitionFrames(scenes[i - 1], s, fps);
    if (i > 0 && tf > 0) {
      items.push(<TransitionSeries.Transition key={`t-${s.id}`} presentation={presentation(s.transition.type)} timing={linearTiming({ durationInFrames: tf })} />);
    }
    const n = sceneFrames(s, fps);
    items.push(
      <TransitionSeries.Sequence key={s.id} durationInFrames={n}>
        <SceneView scene={s} url={url} total={n} />
      </TransitionSeries.Sequence>
    );
  });

  return (
    <AbsoluteFill style={{ background: '#000' }}>
      <div style={{ position: 'relative', width: canvasW, height: canvasH, transform: `scale(${scale})`, transformOrigin: '0 0', overflow: 'hidden' }}>
        <TransitionSeries>{items}</TransitionSeries>
      </div>
      {music && music.src ? <Audio src={url(music.src)} volume={music.volume ?? 0.3} loop /> : null}
    </AbsoluteFill>
  );
};
