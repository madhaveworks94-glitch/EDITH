// Timeline math. Must stay identical to src/timeline.ts
export const sceneFrames = (scene, fps) => Math.max(1, Math.round((Number(scene.duration) || 3) * fps));

export function transitionFrames(prev, scene, fps) {
  const t = scene.transition;
  if (!prev || !t || t.type === 'none') return 0;
  const want = Math.round((Number(t.duration) || 0.5) * fps);
  const cap = Math.floor(0.45 * Math.min(sceneFrames(prev, fps), sceneFrames(scene, fps)));
  return Math.max(0, Math.min(want, cap));
}

export function sceneStarts(scenes, fps) {
  const starts = [];
  let cursor = 0;
  scenes.forEach((s, i) => {
    if (i > 0) cursor -= transitionFrames(scenes[i - 1], s, fps);
    starts.push(cursor);
    cursor += sceneFrames(s, fps);
  });
  return starts;
}

export function totalFrames(scenes, fps) {
  if (!scenes.length) return fps * 2;
  const starts = sceneStarts(scenes, fps);
  const last = scenes.length - 1;
  return Math.max(1, starts[last] + sceneFrames(scenes[last], fps));
}
