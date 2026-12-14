import { describe, expect, it } from 'vitest';
import { cameraResponse, cameraFlightEase, wheelZoomImpulse } from './cameraMotion';

describe('game-style camera response', () => {
  it('has the same settling time regardless of frame rate', () => {
    const residual = (fps: number) => Array.from({ length: fps }).reduce<number>(value => value * (1 - cameraResponse(1 / fps)), 1);
    expect(residual(30)).toBeCloseTo(residual(144), 8);
    expect(residual(60)).toBeCloseTo(residual(144), 8);
  });
  it('starts and ends flights gently without overshooting', () => {
    expect(cameraFlightEase(0)).toBe(0);
    expect(cameraFlightEase(1)).toBe(1);
    expect(cameraFlightEase(.01)).toBeLessThan(.0001);
    expect(cameraFlightEase(.99)).toBeGreaterThan(.9999);
    expect(cameraFlightEase(.5)).toBe(.5);
  });
  it('normalizes wheel units and limits spikes', () => {
    expect(wheelZoomImpulse(3, 1, 800)).toBe(wheelZoomImpulse(48, 0, 800));
    expect(wheelZoomImpulse(-10000, 0, 800)).toBe(.24);
    expect(wheelZoomImpulse(10000, 0, 800)).toBe(-.24);
  });
});
