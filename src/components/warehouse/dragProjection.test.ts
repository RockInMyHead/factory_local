import { expect, it, vi } from 'vitest';
import { PerspectiveCamera } from 'three';
import { createDragProjection } from './dragProjection';

it('retains the grabbed height and projection even if the live camera changes', () => {
  const canvas = document.createElement('canvas');
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 1000, height: 800 } as DOMRect);
  const camera = new PerspectiveCamera(50, 1.25, 0.1, 1000);
  camera.position.set(0, 20, 20);
  camera.lookAt(0, 5, 0);
  const project = createDragProjection(camera, canvas, 5);
  const initial = project(500, 400)!.clone();
  camera.position.set(100, 100, 100);
  camera.updateMatrixWorld();
  expect(project(500, 400)!.distanceTo(initial)).toBeLessThan(1e-8);
  expect(project(510, 400)!.y).toBeCloseTo(5);
  expect(project(510, 400)!.distanceTo(initial)).toBeLessThan(1);
});
