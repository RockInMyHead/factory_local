import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { clamp, type Point } from './plannerGeometry';

export type Camera = { x: number; y: number; scale: number };
export function usePlannerCamera(svgRef: RefObject<SVGSVGElement>, minScale = 8) {
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 60 });
  const cameraRef = useRef(camera);
  const [size, setSize] = useState({ width: 1200, height: 800 });
  const frame = useRef(0);
  const update = useCallback((next: Camera) => {
    cameraRef.current = { ...next, scale: clamp(next.scale, minScale, 800) };
    if (!frame.current) frame.current = requestAnimationFrame(() => {
      frame.current = 0; setCamera(cameraRef.current);
    });
  }, [minScale]);
  const toWorld = (clientX: number, clientY: number): Point => {
    const rect = svgRef.current!.getBoundingClientRect(), c = cameraRef.current;
    return [c.x + (clientX - rect.left - rect.width / 2) / c.scale, c.y + (clientY - rect.top - rect.height / 2) / c.scale];
  };
  const zoomAt = useCallback((factor: number, clientX?: number, clientY?: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const px = (clientX ?? rect.left + rect.width / 2) - rect.left - rect.width / 2;
    const py = (clientY ?? rect.top + rect.height / 2) - rect.top - rect.height / 2;
    const c = cameraRef.current, scale = clamp(c.scale * factor, minScale, 800);
    update({ x: c.x + px / c.scale - px / scale, y: c.y + py / c.scale - py / scale, scale });
  }, [svgRef, minScale, update]);
  // A native non-passive listener cancels browser pinch zoom. Never round the
  // fractional deltas delivered by trackpads; synchronize camera updates by RAF.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const resize = () => { const r = svg.getBoundingClientRect(); setSize({ width: r.width, height: r.height }); };
    const observer = new ResizeObserver(resize); observer.observe(svg); resize();
    let gestureScale = 1, gesturing = false;
    const wheel = (e: WheelEvent) => {
      e.preventDefault(); if (gesturing) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? svg.clientHeight : 1;
      // Pixel-resolution scrolling is a two-axis pan gesture. Do not switch
      // between pan and zoom as its direction changes halfway through a swipe.
      // Discrete (line/page) mouse wheels and Ctrl/pinch retain zoom behavior.
      const pan = !e.ctrlKey && (e.shiftKey || e.deltaMode === 0 || e.deltaX !== 0);
      if (pan) {
        const c = cameraRef.current;
        update({ ...c, x: c.x + (e.shiftKey ? e.deltaX || e.deltaY : e.deltaX) * unit / c.scale, y: c.y + (e.shiftKey ? 0 : e.deltaY * unit / c.scale) });
      } else zoomAt(Math.exp(-clamp(e.deltaY * unit, -200, 200) * (e.ctrlKey ? 0.012 : 0.003)), e.clientX, e.clientY);
    };
    type Gesture = Event & { scale: number; clientX: number; clientY: number };
    const start = (e: Event) => { e.preventDefault(); gesturing = true; gestureScale = (e as Gesture).scale || 1; };
    const change = (event: Event) => { event.preventDefault(); const e = event as Gesture, next = e.scale || 1; zoomAt(next / gestureScale, e.clientX || undefined, e.clientY || undefined); gestureScale = next; };
    const end = (e: Event) => { e.preventDefault(); gesturing = false; };
    // Capture the event before browser/app overlays can consume it. This is
    // especially important for a physical mouse wheel over SVG child nodes.
    svg.addEventListener('wheel', wheel, { passive: false, capture: true });
    svg.addEventListener('gesturestart', start, { passive: false }); svg.addEventListener('gesturechange', change, { passive: false }); svg.addEventListener('gestureend', end, { passive: false });
    return () => {
      observer.disconnect(); cancelAnimationFrame(frame.current); frame.current = 0;
      svg.removeEventListener('wheel', wheel, true); svg.removeEventListener('gesturestart', start); svg.removeEventListener('gesturechange', change); svg.removeEventListener('gestureend', end);
    };
  }, [svgRef, update, zoomAt]);
  return { camera, cameraRef, size, update, toWorld, zoomAt,
    viewBox: `${camera.x - size.width / (2 * camera.scale)} ${camera.y - size.height / (2 * camera.scale)} ${size.width / camera.scale} ${size.height / camera.scale}` };
}
