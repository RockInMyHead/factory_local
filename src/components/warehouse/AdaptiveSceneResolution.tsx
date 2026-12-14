import { useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { nextSceneDpr } from './scenePerformance';

/** Change pixel workload slowly; geometry, picking and camera stay unchanged. */
export function AdaptiveSceneResolution() {
  const setDpr = useThree((state) => state.setDpr);
  const maximum = useRef(Math.min(2, window.devicePixelRatio || 1));
  const sample = useRef({ elapsed: 0, frames: 0, cooldown: 2 });
  useFrame((state, delta) => {
    const s = sample.current;
    // Background-tab pauses must not lower the visible scene's resolution.
    if (document.hidden || delta > 0.25) { s.elapsed = 0; s.frames = 0; return; }
    if (s.cooldown > 0) { s.cooldown -= delta; return; }
    s.elapsed += delta;
    s.frames++;
    if (s.elapsed < 2) return;
    const current = state.viewport.dpr;
    const next = nextSceneDpr(current, maximum.current, s.elapsed / s.frames);
    s.elapsed = 0;
    s.frames = 0;
    if (next !== current) { setDpr(next); s.cooldown = 5; }
  });
  return null;
}
