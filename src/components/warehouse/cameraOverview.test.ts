import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { getFloorOverview } from './cameraOverview';

describe('warehouse overview', () => {
  it.each([[40, 40, 1.8], [300, 500, 1.8], [500, 100, 0.6]])(
    'fits a %s × %s warehouse at aspect %s', (width, depth, aspect) => {
      const floor = { width, depth, centerX: 73, centerZ: -42 };
      const view = getFloorOverview(floor, 50, aspect);
      const camera = new THREE.PerspectiveCamera(50, aspect, 0.5, view.far);
      camera.position.copy(view.position);
      camera.lookAt(view.target);
      camera.updateMatrixWorld();
      for (const x of [-width / 2, width / 2]) {
        for (const z of [-depth / 2, depth / 2]) {
          for (const y of [0, 10]) {
            const projected = new THREE.Vector3(x + floor.centerX, y, z + floor.centerZ).project(camera);
            expect(Math.abs(projected.x)).toBeLessThan(1);
            expect(Math.abs(projected.y)).toBeLessThan(1);
            expect(projected.z).toBeLessThan(1);
          }
        }
      }
      expect(view.maxDistance).toBeGreaterThan(camera.position.distanceTo(view.target));
    },
  );
  it('allows zooming out beyond the old fixed limit for large floors', () => {
    expect(getFloorOverview({ width: 300, depth: 500, centerX: 0, centerZ: 0 }).maxDistance).toBeGreaterThan(58);
  });
});
