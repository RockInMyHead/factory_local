import { describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera } from 'three';
import { groundSnapRadius } from './dragScreenSnap';

describe('screen-space drag snapping', () => {
  it('adjusts capture with camera distance and caps large world-space corrections', () => {
    const canvas = document.createElement('canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ width: 1200, height: 800 } as DOMRect);
    const camera = new PerspectiveCamera(50, 1200 / 800, 0.1, 1000);
    camera.position.set(0, 5, 5);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const near = groundSnapRadius(camera, canvas, [0, 0]);
    camera.position.set(0, 60, 60);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const far = groundSnapRadius(camera, canvas, [0, 0]);
    expect(far[0]).toBeGreaterThan(near[0]);
    expect(far[1]).toBeGreaterThan(near[1]);
    expect(near[0]).toBeGreaterThan(0);
    expect(Math.max(...far)).toBeLessThanOrEqual(0.15);
  });
});
