import * as THREE from 'three';

export function getFloorOverview(
  floor: { width: number; depth: number; centerX: number; centerZ: number },
  fov = 50,
  aspect = 1,
) {
  const direction = new THREE.Vector3(0, 0.72, 0.62).normalize();
  const up = new THREE.Vector3(0, direction.z, -direction.y);
  const tanVertical = Math.tan(THREE.MathUtils.degToRad(fov / 2));
  const tanHorizontal = tanVertical * Math.max(0.1, aspect);
  let distance = 18;
  // Fit every corner, including room height, with space around the scene.
  for (const x of [-floor.width / 2, floor.width / 2]) {
    for (const z of [-floor.depth / 2, floor.depth / 2]) {
      for (const y of [0, 10]) {
        const corner = new THREE.Vector3(x, y, z);
        const towardsCamera = corner.dot(direction);
        distance = Math.max(distance, towardsCamera + Math.max(
          Math.abs(x) / tanHorizontal,
          Math.abs(corner.dot(up)) / tanVertical,
        ) * 1.15);
      }
    }
  }
  const target = new THREE.Vector3(floor.centerX, 0, floor.centerZ);
  const maxDistance = Math.max(58, distance * 2);
  return {
    target,
    position: target.clone().addScaledVector(direction, distance),
    maxDistance,
    far: Math.max(120, maxDistance + Math.hypot(floor.width, floor.depth) + 100),
  };
}
