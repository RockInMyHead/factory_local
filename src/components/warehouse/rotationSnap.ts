const DEGREE = Math.PI / 180;
export const MAJOR_ANGLE_STEP = 45 * DEGREE;
const CAPTURE = 3 * DEGREE;
const RELEASE = 6 * DEGREE;

/** Keep an acquired angle until the pointer leaves its wider release zone. */
export function snapRotation(raw: number, held: number | null, alt = false, shift = false) {
  if (alt) return { angle: raw, held: null };
  if (shift) return { angle: Math.round(raw / (15 * DEGREE)) * 15 * DEGREE, held: null };
  if (held !== null && Math.abs(raw - held) <= RELEASE) return { angle: held, held };
  const nearest = Math.round(raw / MAJOR_ANGLE_STEP) * MAJOR_ANGLE_STEP;
  return Math.abs(raw - nearest) <= CAPTURE
    ? { angle: nearest, held: nearest }
    : { angle: raw, held: null };
}
