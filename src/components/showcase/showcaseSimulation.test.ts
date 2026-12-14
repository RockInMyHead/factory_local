import { describe, expect, it } from 'vitest';
import { sampleActor, SHOWCASE_ACTORS } from './showcaseSimulation';

describe('independent showcase simulation', () => {
  it('moves at the requested ground speed between corners', () => {
    const actor = { ...SHOWCASE_ACTORS[0], offset: 0 };
    const start = sampleActor(actor, 0);
    const end = sampleActor(actor, 2);
    expect(Math.hypot(end.x - start.x, end.z - start.z)).toBeCloseTo(actor.speed * 2);
    expect(sampleActor(actor, 60 / 30)).toEqual(sampleActor(actor, 120 / 60));
  });

  it('returns to the same point when a full route completes', () => {
    for (const actor of SHOWCASE_ACTORS) {
      const length = actor.route.slice(1).reduce((sum, point, index) => sum + Math.hypot(point[0] - actor.route[index][0], point[2] - actor.route[index][2]), 0);
      const start = sampleActor(actor, 0);
      const end = sampleActor(actor, length / actor.speed);
      expect(end.x).toBeCloseTo(start.x);
      expect(end.z).toBeCloseTo(start.z);
    }
  });

  it('keeps vehicles within their routes during repeated loops', () => {
    for (const actor of SHOWCASE_ACTORS) {
      for (let seconds = 0; seconds < 1200; seconds += 0.7) {
        const position = sampleActor(actor, seconds);
        expect(Number.isFinite(position.heading)).toBe(true);
        expect(position.x).toBeGreaterThanOrEqual(Math.min(...actor.route.map((p) => p[0])) - 1e-6);
        expect(position.x).toBeLessThanOrEqual(Math.max(...actor.route.map((p) => p[0])) + 1e-6);
        expect(position.z).toBeGreaterThanOrEqual(Math.min(...actor.route.map((p) => p[2])) - 1e-6);
        expect(position.z).toBeLessThanOrEqual(Math.max(...actor.route.map((p) => p[2])) + 1e-6);
      }
    }
  });
});
