export function applyCameraZoom(controls: { dollyIn: (scale: number) => void }, factor: number) {
  if (!Number.isFinite(factor) || factor <= 0) return;
  // OrbitControls multiplies camera distance in dollyIn: a larger visual
  // magnification therefore requires the reciprocal distance scale.
  controls.dollyIn(1 / factor);
}
