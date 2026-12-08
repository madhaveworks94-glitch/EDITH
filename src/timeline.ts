// Must stay identical to server/timeline.js
import type { Scene } from './types';

export const sceneFrames = (scene: Scene, fps: number) => Math.max(1, Math.round((Number(scene.duration) || 3) * fps));

export function transitionFrames(prev: Scene | undefined, scene: Scene, fps: number) {
  const t = scene.transition;
  if (!prev || !t || t.type === 'none') return 0;
  const want = Math.round((Number(t.duration) || 0.5) * fps);
  const cap = Math.floor(0.45 * Math.min(sceneFrames(prev, fps), sceneFrames(scene, fps)));
  return Math.max(0, Math.min(want, cap));
}

export function totalFrames(scenes: Scene[], fps: number) {
  if (!scenes || !scenes.length) return fps * 2;
  let cursor = 0;
  let end = 0;
  scenes.forEach((s, i) => {
    if (i > 0) cursor -= transitionFrames(scenes[i - 1], s, fps);
    end = cursor + sceneFrames(s, fps);
    cursor = end;
  });
  return Math.max(1, end);
}
