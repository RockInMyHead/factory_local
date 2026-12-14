/** Exponential response: identical settling time at 30, 60 and 144 FPS. */
export function cameraResponse(deltaSeconds: number, timeConstant = 0.1) {
  return 1 - Math.exp(-Math.max(0, Math.min(deltaSeconds, 0.1)) / timeConstant);
}

/** Zero velocity at both ends avoids the initial kick of an ease-out flight. */
export function cameraFlightEase(progress: number) {
  const t = Math.max(0, Math.min(1, progress));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export function wheelZoomImpulse(delta: number, mode: number, pageHeight: number) {
  const pixels = delta * (mode === 1 ? 16 : mode === 2 ? pageHeight : 1);
  return -Math.max(-160, Math.min(160, pixels)) * 0.0015;
}
