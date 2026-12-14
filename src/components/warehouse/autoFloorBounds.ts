type Floor = { width: number; depth: number; centerX: number; centerZ: number };
export function extendFloorToPoints(floor: Floor, points: [number, number][]): Floor {
  let minX = floor.centerX - floor.width / 2, maxX = floor.centerX + floor.width / 2;
  let minZ = floor.centerZ - floor.depth / 2, maxZ = floor.centerZ + floor.depth / 2;
  for (const [x, z] of points) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    minX = Math.min(minX, Math.floor(x)); maxX = Math.max(maxX, Math.ceil(x));
    minZ = Math.min(minZ, Math.floor(z)); maxZ = Math.max(maxZ, Math.ceil(z));
  }
  if (maxX - minX === floor.width && maxZ - minZ === floor.depth) return floor;
  return { width: maxX - minX, depth: maxZ - minZ, centerX: (minX + maxX) / 2, centerZ: (minZ + maxZ) / 2 };
}
