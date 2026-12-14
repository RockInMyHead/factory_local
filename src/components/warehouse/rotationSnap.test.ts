import { describe, expect, it } from 'vitest';
import { snapRotation } from './rotationSnap';

const rad = (degrees: number) => degrees * Math.PI / 180;
describe('rotation angle assistance', () => {
  it('captures major angles but preserves precise movement elsewhere', () => {
    expect(snapRotation(rad(88), null).angle).toBeCloseTo(rad(90));
    expect(snapRotation(rad(43), null).angle).toBeCloseTo(rad(45));
    expect(snapRotation(rad(81.5), null).angle).toBeCloseTo(rad(81.5));
  });
  it('holds through pointer jitter and releases beyond the wider zone', () => {
    const acquired = snapRotation(rad(88), null);
    const held = snapRotation(rad(95), acquired.held);
    expect(held.angle).toBeCloseTo(rad(90));
    expect(snapRotation(rad(97), held.held).angle).toBeCloseTo(rad(97));
  });
  it('keeps full turns continuous across zero and negative angles', () => {
    expect(snapRotation(rad(359), null).angle).toBeCloseTo(rad(360));
    expect(snapRotation(rad(364), rad(360)).angle).toBeCloseTo(rad(360));
    expect(snapRotation(rad(-44), null).angle).toBeCloseTo(rad(-45));
    expect(snapRotation(rad(721), null).angle).toBeCloseTo(rad(720));
  });
  it('allows Alt to release the lock and Shift to use 15 degree increments', () => {
    expect(snapRotation(rad(92), rad(90), true)).toEqual({ angle: rad(92), held: null });
    expect(snapRotation(rad(28), null, false, true).angle).toBeCloseTo(rad(30));
    expect(snapRotation(rad(28), null, true, true).angle).toBeCloseTo(rad(28));
  });
});
