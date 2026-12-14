#!/usr/bin/env node

const baseUrl = (process.env.TRACKING_BASE_URL || 'http://localhost:3001').replace(/\/+$/, '');
const login = process.env.TRACKING_LOGIN || process.env.LOGIN || '';
const password = process.env.TRACKING_PASSWORD || process.env.PASSWORD || '';
const intervalMs = Math.max(250, Number(process.env.TRACKING_INTERVAL_MS || 1400) || 1400);
const employeeCount = Math.max(1, Math.min(12, Number(process.env.TRACKING_EMPLOYEES || 3) || 3));

if (!login || !password) {
  console.error('Задайте TRACKING_LOGIN и TRACKING_PASSWORD');
  process.exit(1);
}

async function jsonFetch(path, options = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function territories(state) {
  return (state.floorZones || []).flatMap((zone) => {
    const parts = zone.parts?.length ? zone.parts : [zone];
    return parts.map((part) => ({
      minX: Math.min(Number(part.minX), Number(part.maxX)),
      maxX: Math.max(Number(part.minX), Number(part.maxX)),
      minZ: Math.min(Number(part.minZ), Number(part.maxZ)),
      maxZ: Math.max(Number(part.minZ), Number(part.maxZ)),
    }));
  }).filter((part) => Number.isFinite(part.minX) && Number.isFinite(part.maxX) && Number.isFinite(part.minZ) && Number.isFinite(part.maxZ));
}

function clampToTerritory(x, z, areas) {
  if (!areas.length) return [x, z];
  const inside = areas.find((area) => x >= area.minX && x <= area.maxX && z >= area.minZ && z <= area.maxZ);
  if (inside) return [x, z];
  let best = null;
  for (const area of areas) {
    const cx = clamp(x, area.minX + 0.5, area.maxX - 0.5);
    const cz = clamp(z, area.minZ + 0.5, area.maxZ - 0.5);
    const distance = Math.hypot(cx - x, cz - z);
    if (!best || distance < best.distance) best = { x: cx, z: cz, distance };
  }
  return [best.x, best.z];
}

function planBounds(state) {
  const areas = territories(state);
  const plans = Object.values(state.warehouse2DPlans || {});
  const plan = plans.find((item) => item.roomId === state.activeRoomId && item.floorIndex === state.activeFloorIndex) || plans[0] || null;
  const fallback = state.floorPlan
    ? {
        minX: state.floorPlan.centerX - state.floorPlan.width / 2,
        maxX: state.floorPlan.centerX + state.floorPlan.width / 2,
        minZ: state.floorPlan.centerZ - state.floorPlan.depth / 2,
        maxZ: state.floorPlan.centerZ + state.floorPlan.depth / 2,
      }
    : { minX: -20, maxX: 20, minZ: -18, maxZ: 18 };
  const planPoints = (plan?.elements || []).flatMap((element) => {
    const w = Math.max(0.2, Number(element.width) || 0.2) / 2;
    const d = Math.max(0.2, Number(element.depth) || 0.2) / 2;
    return [[element.x - w, element.z - d], [element.x + w, element.z + d]];
  });
  const shelfPoints = (state.shelves || []).flatMap((shelf) => {
    const x = Number(shelf.position?.[0]) || 0;
    const z = Number(shelf.position?.[2]) || 0;
    const w = Math.max(0.2, Number(shelf.width) || 1.2) / 2;
    const d = Math.max(0.2, Number(shelf.depth) || 0.8) / 2;
    return [[x - w, z - d], [x + w, z + d]];
  });
  const areaPoints = areas.flatMap((area) => [[area.minX, area.minZ], [area.maxX, area.maxZ]]);
  const points = (areaPoints.length ? areaPoints : [...planPoints, ...shelfPoints]).filter((point) => Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1])));
  if (!points.length) return { plan, bounds: fallback };
  return {
    plan,
    bounds: {
      minX: Math.min(...points.map((point) => point[0])) + 0.4,
      maxX: Math.max(...points.map((point) => point[0])) - 0.4,
      minZ: Math.min(...points.map((point) => point[1])) + 0.4,
      maxZ: Math.max(...points.map((point) => point[1])) - 0.4,
    },
  };
}

function buildWaypoints(state) {
  const { plan, bounds } = planBounds(state);
  const areas = territories(state);
  const elements = (plan?.elements || []).filter((element) => !['wall', 'door', 'window', 'opening'].includes(element.kind));
  const waypoints = [];
  const pushPoint = (x, z) => waypoints.push(clampToTerritory(clamp(x, bounds.minX, bounds.maxX), clamp(z, bounds.minZ, bounds.maxZ), areas));
  const laneAreas = areas.length ? areas : [bounds];
  for (const area of laneAreas) {
    const width = Math.max(2, area.maxX - area.minX);
    const depth = Math.max(2, area.maxZ - area.minZ);
    for (const z of [0.2, 0.5, 0.8].map((ratio) => area.minZ + depth * ratio)) {
      pushPoint(area.minX + width * 0.12, z);
      pushPoint(area.maxX - width * 0.12, z);
    }
    for (const x of [0.18, 0.5, 0.82].map((ratio) => area.minX + width * ratio)) {
      pushPoint(x, area.minZ + depth * 0.14);
      pushPoint(x, area.maxZ - depth * 0.14);
    }
  }
  for (const element of elements.slice(0, 20)) {
    const side = Math.max(1.4, Math.max(Number(element.width) || 1, Number(element.depth) || 1) / 2 + 0.9);
    pushPoint(element.x - side, element.z);
    pushPoint(element.x + side, element.z);
    pushPoint(element.x, element.z - side);
    pushPoint(element.x, element.z + side);
  }
  for (const shelf of (state.shelves || []).slice(0, 30)) {
    const x = Number(shelf.position?.[0]) || 0;
    const z = Number(shelf.position?.[2]) || 0;
    const side = Math.max(1.4, Math.max(Number(shelf.width) || 1, Number(shelf.depth) || 1) / 2 + 0.9);
    pushPoint(x - side, z);
    pushPoint(x + side, z);
    pushPoint(x, z - side);
    pushPoint(x, z + side);
  }
  for (const zone of (state.floorZones || []).slice(0, 12)) {
    pushPoint((Number(zone.minX) + Number(zone.maxX)) / 2, (Number(zone.minZ) + Number(zone.maxZ)) / 2);
  }
  return waypoints.length ? waypoints : [[bounds.minX, bounds.minZ], [bounds.maxX, bounds.minZ], [bounds.maxX, bounds.maxZ], [bounds.minX, bounds.maxZ]];
}

function makeWalker(index, waypoints) {
  const start = Math.floor(Math.random() * waypoints.length);
  return {
    userId: null,
    trackerId: `emu-worker-${index + 1}`,
    x: waypoints[start][0],
    z: waypoints[start][1],
    target: (start + 1 + index * 3) % waypoints.length,
    speed: 0.55 + Math.random() * 0.65,
  };
}

function stepWalker(walker, waypoints) {
  const target = waypoints[walker.target];
  const dx = target[0] - walker.x;
  const dz = target[1] - walker.z;
  const distance = Math.hypot(dx, dz);
  if (distance < 0.35) {
    walker.target = Math.floor(Math.random() * waypoints.length);
    return stepWalker(walker, waypoints);
  }
  const step = Math.min(distance, walker.speed + Math.random() * 0.3);
  walker.x += (dx / distance) * step + (Math.random() - 0.5) * 0.18;
  walker.z += (dz / distance) * step + (Math.random() - 0.5) * 0.18;
  return walker;
}

async function main() {
  const auth = await jsonFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ login, password }),
  });
  const token = auth.token;
  const state = await jsonFetch('/api/warehouse/state', { headers: { Authorization: `Bearer ${token}` } });
  const waypoints = buildWaypoints(state);
  const areas = territories(state);
  const walkers = Array.from({ length: employeeCount }, (_, index) => makeWalker(index, waypoints));
  if (auth.user?.id) walkers[0].userId = auth.user.id;

  console.log(`Tracking emulator started: ${employeeCount} walkers, ${waypoints.length} waypoints, ${baseUrl}`);
  console.log('Open /monitoring in the app to watch realtime trajectories.');

  setInterval(async () => {
    for (const walker of walkers) {
      stepWalker(walker, waypoints);
      [walker.x, walker.z] = clampToTerritory(walker.x, walker.z, areas);
      try {
        await jsonFetch('/api/tracking/positions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            userId: walker.userId ?? null,
            trackerId: walker.trackerId,
            x: Number(walker.x.toFixed(3)),
            z: Number(walker.z.toFixed(3)),
            speed: Number(walker.speed.toFixed(2)),
            accuracy: 1.5,
            source: 'emulator',
          }),
        });
      } catch (error) {
        console.error(`[${walker.trackerId}]`, error.message || error);
      }
    }
  }, intervalMs);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
