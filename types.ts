export type Anim = {
  in?: string; out?: string; loop?: string; delay?: number; duration?: number;
};

export type El = {
  id: string;
  type: 'text' | 'image' | 'video' | 'shape' | 'audio';
  tag?: string;
  x: number; y: number; w: number; h: number;
  rotation?: number; opacity?: number;
  anim?: Anim;
  // text
  text?: string; fontSize?: number; fontWeight?: number; color?: string; fontFamily?: string;
  align?: 'left' | 'center' | 'right'; valign?: 'top' | 'center' | 'bottom';
  lineHeight?: number; letterSpacing?: number; shadow?: boolean; bg?: string; padding?: number;
  // media
  src?: string; fit?: 'cover' | 'contain' | 'fill'; radius?: number; volume?: number; muted?: boolean; startFrom?: number;
  // shape
  shape?: 'rect' | 'circle'; fill?: string; stroke?: string; strokeWidth?: number;
};

export type Scene = {
  id: string;
  name: string;
  duration: number;
  background: { type: 'color' | 'gradient' | 'image'; value: string };
  transition: { type: 'none' | 'fade' | 'slide' | 'wipe' | 'flip'; duration: number };
  elements: El[];
};

export type Props = {
  scenes: Scene[];
  fps: number;
  canvasW: number;
  canvasH: number;
  width: number;
  height: number;
  baseUrl: string;
  music: { src: string; volume: number } | null;
};
