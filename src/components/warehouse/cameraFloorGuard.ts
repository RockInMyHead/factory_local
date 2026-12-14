import type { Vector3 } from 'three';

/** Keep both the orbit anchor and the camera above the warehouse floor. */
export function constrainCameraToFloor(position: Vector3, target: Vector3, clearance = 1) {
  if (target.y < 0) {
    position.y -= target.y;
    target.y = 0;
  }
  position.y = Math.max(clearance, position.y);
}
