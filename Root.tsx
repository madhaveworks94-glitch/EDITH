import React from 'react';
import { Composition } from 'remotion';
import { Main } from './Main';
import { totalFrames } from './timeline';

const defaultProps = {
  scenes: [],
  fps: 30,
  canvasW: 1920,
  canvasH: 1080,
  width: 1920,
  height: 1080,
  baseUrl: '',
  music: null,
};

export const Root: React.FC = () => (
  <Composition
    id="Edith"
    component={Main as any}
    durationInFrames={60}
    fps={30}
    width={1920}
    height={1080}
    defaultProps={defaultProps as any}
    calculateMetadata={({ props }: any) => ({
      durationInFrames: totalFrames(props.scenes, props.fps),
      fps: props.fps,
      width: props.width,
      height: props.height,
    })}
  />
);
