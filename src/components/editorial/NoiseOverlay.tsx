import { useId } from 'react';

/** Fractal noise at 0.03 opacity, fixed full viewport — matches landing editorial spec */
export function NoiseOverlay() {
  const id = useId().replace(/:/g, '');
  const filterId = `noise-${id}`;

  return (
    <div className="pointer-events-none fixed inset-0 z-[100]" aria-hidden>
      <svg className="h-full w-full opacity-[0.03]" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <filter id={filterId}>
            <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="4" stitchTiles="stitch" />
          </filter>
        </defs>
        <rect width="100%" height="100%" filter={`url(#${filterId})`} />
      </svg>
    </div>
  );
}
