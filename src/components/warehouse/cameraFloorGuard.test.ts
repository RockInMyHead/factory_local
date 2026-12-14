import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { constrainCameraToFloor } from './cameraFloorGuard';

describe('camera floor stop', () => {
  it('allows close inspection while keeping a floor clearance', () => {
    const position = new Vector3(0, 0.45, 0.4);
    constrainCameraToFloor(position, new Vector3(), 0.3);
    expect(position.y).toBe(0.45);
    position.y = -0.1;
    constrainCameraToFloor(position, new Vector3(), 0.3);
    expect(position.y).toBe(0.3);
  });
  it('stops camera before its near plane crosses the floor', () => {
    const position = new Vector3(4, -3, 8);
    constrainCameraToFloor(position, new Vector3());
    expect(position.toArray()).toEqual([4, 1, 8]);
  });
  it('raises an underground orbit target without shifting horizontal framing', () => {
    const position = new Vector3(4, 2, 8);
    const target = new Vector3(3, -5, 7);
    constrainCameraToFloor(position, target);
    expect(target.toArray()).toEqual([3, 0, 7]);
    expect(position.toArray()).toEqual([4, 7, 8]);
  });
  it('leaves normal navigation unchanged', () => {
    const position = new Vector3(4, 20, 8);
    const target = new Vector3(3, 2, 7);
    constrainCameraToFloor(position, target);
    expect(position.toArray()).toEqual([4, 20, 8]);
    expect(target.toArray()).toEqual([3, 2, 7]);
  });
});
