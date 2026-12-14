import { Camera, Vector3 } from 'three';

type Point = [number, number];

/** Figma-style capture distance is measured on screen, not in warehouse metres. */
export function groundSnapRadius(camera: Camera, canvas: HTMLElement, at: Point, pixels = 6): Point {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return [0.08, 0.08];
  const center = new Vector3(at[0], 0, at[1]).project(camera);
  const projectedX = new Vector3(at[0] + 1, 0, at[1]).project(camera);
  const projectedZ = new Vector3(at[0], 0, at[1] + 1).project(camera);
  const metresForPixels = (projected: Vector3) => {
    const pixelsPerMetre = Math.hypot((projected.x - center.x) * width / 2, (projected.y - center.y) * height / 2);
    return Math.max(0.002, Math.min(0.15, pixels / Math.max(1, pixelsPerMetre)));
  };
  return [metresForPixels(projectedX), metresForPixels(projectedZ)];
}
