import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRef } from 'react';
import { usePlannerCamera } from './usePlannerCamera';

function Harness({ minScale = 8 }: { minScale?: number }) {
  const ref = useRef<SVGSVGElement>(null);
  const camera = usePlannerCamera(ref, minScale);
  return <svg ref={ref} data-testid="camera" viewBox={camera.viewBox} />;
}
describe('planner trackpad and mouse camera', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 100, left: 0, top: 100, right: 1000, bottom: 700, width: 1000, height: 600, toJSON() {} });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
  function wheel(svg: SVGElement, options: WheelEventInit) {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 700, clientY: 350, ...options });
    act(() => { svg.dispatchEvent(event); vi.advanceTimersByTime(20); });
    return event;
  }
  const box = (svg: SVGElement) => svg.getAttribute('viewBox')!.split(' ').map(Number);
  it('allows a lower monitoring zoom without changing the editor default', () => {
    const standard = render(<Harness />);
    wheel(standard.getByTestId('camera') as unknown as SVGElement, { deltaY: 200, ctrlKey: true });
    expect(box(standard.getByTestId('camera') as unknown as SVGElement)[2]).toBeCloseTo(125);
    standard.unmount();
    const monitoring = render(<Harness minScale={0.5} />);
    wheel(monitoring.getByTestId('camera') as unknown as SVGElement, { deltaY: 200, ctrlKey: true });
    expect(box(monitoring.getByTestId('camera') as unknown as SVGElement)[2]).toBeGreaterThan(125);
    monitoring.unmount();
  });
  it('retains tiny fractional pinch deltas and prevents the browser from zooming the page', () => {
    const { getByTestId, unmount } = render(<Harness />), svg = getByTestId('camera') as unknown as SVGElement;
    const before = box(svg);
    const e = wheel(svg, { deltaY: -0.02, ctrlKey: true });
    expect(e.defaultPrevented).toBe(true);
    const after = box(svg);
    expect(after[2]).toBeLessThan(before[2]);
    expect(before[0] + before[2] * 0.7).toBeCloseTo(after[0] + after[2] * 0.7, 10);
    expect(before[1] + before[3] * 250 / 600).toBeCloseTo(after[1] + after[3] * 250 / 600, 10);
    unmount();
    const clean = new WheelEvent('wheel', { cancelable: true }); svg.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
  });
  it('accumulates high frequency deltas before a frame instead of overwriting them', () => {
    const { getByTestId, unmount } = render(<Harness />), svg = getByTestId('camera') as unknown as SVGElement;
    const before = box(svg);
    act(() => {
      for (let i = 0; i < 20; i++) svg.dispatchEvent(new WheelEvent('wheel', { deltaY: -0.1, ctrlKey: true, cancelable: true, clientX: 500, clientY: 400 }));
      vi.advanceTimersByTime(20);
    });
    expect(box(svg)[2]).toBeCloseTo(before[2] / Math.exp(2 * 0.012), 10);
    unmount();
  });
  it('supports ordinary wheel zoom, shift-scroll pan and Safari gesture scale', () => {
    const { getByTestId, unmount } = render(<Harness />), svg = getByTestId('camera') as unknown as SVGElement;
    const before = box(svg); wheel(svg, { deltaY: -3, deltaMode: 1 }); expect(box(svg)[2]).toBeLessThan(before[2]);
    const zoomed = box(svg); wheel(svg, { deltaY: 40, shiftKey: true });
    expect(box(svg)[2]).toBe(zoomed[2]); expect(box(svg)[0]).toBeGreaterThan(zoomed[0]);
    const initial = box(svg);
    act(() => {
      const start = new Event('gesturestart', { cancelable: true }); Object.assign(start, { scale: 1 }); svg.dispatchEvent(start);
      const change = new Event('gesturechange', { cancelable: true }); Object.assign(change, { scale: 1.5, clientX: 500, clientY: 400 }); svg.dispatchEvent(change);
      svg.dispatchEvent(new Event('gestureend', { cancelable: true })); vi.advanceTimersByTime(20);
      expect(change.defaultPrevented).toBe(true);
    });
    expect(box(svg)[2]).toBeCloseTo(initial[2] / 1.5, 10);
    unmount();
  });
  it('pans vertical and diagonal pixel gestures without changing zoom or dropping either axis', () => {
    const { getByTestId } = render(<Harness />), svg = getByTestId('camera') as unknown as SVGElement;
    const before = box(svg);
    wheel(svg, { deltaY: 60 });
    expect(box(svg)[0]).toBe(before[0]);
    expect(box(svg)[1]).toBeCloseTo(before[1] + 1);
    expect(box(svg)[2]).toBe(before[2]);
    wheel(svg, { deltaX: 12, deltaY: 90 });
    expect(box(svg)[0]).toBeCloseTo(before[0] + 0.2);
    expect(box(svg)[1]).toBeCloseTo(before[1] + 2.5);
    wheel(svg, { deltaX: 60, deltaY: -6 });
    expect(box(svg)[0]).toBeCloseTo(before[0] + 1.2);
    expect(box(svg)[1]).toBeCloseTo(before[1] + 2.4);
    expect(box(svg)[2]).toBe(before[2]);
  });
});
