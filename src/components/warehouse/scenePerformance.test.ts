import { describe, expect, it } from 'vitest';
import { nextSceneDpr, sameRecords } from './scenePerformance';

describe('scene performance safeguards', () => {
  it('keeps unchanged grouped records stable but detects edits and reorderings', () => {
    const a = { id: 'a' }, b = { id: 'b' };
    expect(sameRecords([a, b], [a, b])).toBe(true);
    expect(sameRecords([a, b], [{ ...a }, b])).toBe(false);
    expect(sameRecords([a, b], [b, a])).toBe(false);
    expect(sameRecords([a], [a, b])).toBe(false);
  });
  it('adapts within device bounds and keeps a stable band around normal frame rates', () => {
    expect(nextSceneDpr(2, 2, 1 / 30)).toBe(1.75);
    expect(nextSceneDpr(1, 2, 1 / 20)).toBe(1);
    expect(nextSceneDpr(1.5, 2, 1 / 50)).toBe(1.5);
    expect(nextSceneDpr(1.5, 2, 1 / 60)).toBe(1.75);
    expect(nextSceneDpr(1.25, 1.25, 1 / 60)).toBe(1.25);
  });
});
