import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { OrbitControls } from 'three-stdlib';
import { applyCameraZoom } from './cameraZoom';

describe('zoom buttons', () => {
  it('plus moves closer and minus moves farther', () => {
    const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 1000);
    camera.position.set(0, 20, 20);
    const controls = new OrbitControls(camera, document.createElement('canvas'));
    const initial = camera.position.distanceTo(controls.target);
    applyCameraZoom(controls, 1.1);
    expect(camera.position.distanceTo(controls.target)).toBeCloseTo(initial / 1.1);
    applyCameraZoom(controls, 1 / 1.1);
    expect(camera.position.distanceTo(controls.target)).toBeCloseTo(initial);
    controls.dispose();
  });
  it('ignores invalid factors', () => {
    let calls = 0;
    const controls = { dollyIn: () => { calls++; } };
    for (const factor of [0, -1, NaN, Infinity]) applyCameraZoom(controls, factor);
    expect(calls).toBe(0);
  });
});
