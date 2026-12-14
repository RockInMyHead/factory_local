import { describe, expect, it } from 'vitest';
import { isSecondShelfContentClick } from './shelfContentClick';

describe('shelf content double click', () => {
  const first = { id: 'box-1', time: 1000, x: 120, y: 80 };

  it('requires two nearby clicks on the same object', () => {
    expect(isSecondShelfContentClick(null, first)).toBe(false);
    expect(isSecondShelfContentClick(first, { ...first, time: 1250, x: 125, y: 83 })).toBe(true);
    expect(isSecondShelfContentClick(first, { ...first, id: 'box-2', time: 1250 })).toBe(false);
  });

  it('rejects stale or distant clicks', () => {
    expect(isSecondShelfContentClick(first, { ...first, time: 1550 })).toBe(false);
    expect(isSecondShelfContentClick(first, { ...first, time: 1200, x: 170 })).toBe(false);
  });
});
