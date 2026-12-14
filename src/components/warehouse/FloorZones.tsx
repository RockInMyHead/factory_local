import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Html, Line } from '@react-three/drei';
import { Group, Mesh, Plane, Shape, Vector3 } from 'three';
import { ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import {
  useWarehouseStore,
  FLOOR_ZONE_COLORS,
  FLOOR_ZONE_LABELS,
  type FloorZone,
  type FloorZonePart,
} from '@/store/warehouseStore';
import { useCanEditWarehouse } from '@/store/authStore';
import { toast } from 'sonner';
import { ZoneConflictOverlay } from './ZoneConflictOverlay';
import { handleShelfContentClick } from './shelfContentClick';
import { nonOverlappingZoneParts } from './zoneOverlap';

const ZONE_Y = 0.021;
const PREVIEW_Y = 0.026;
const RESIZE_HANDLE_Y = 0.105;
const RESIZE_HANDLE_SIZE = 0.18;
const ZONE_LABEL_SHOW_DISTANCE = 23;
const ZONE_LABEL_HIDE_DISTANCE = 29;
const floorDragPlane = new Plane(new Vector3(0, 1, 0), 0);
const floorDragPoint = new Vector3();

type ZoneResizeHandle =
  | 'minX'
  | 'maxX'
  | 'minZ'
  | 'maxZ'
  | 'minX-minZ'
  | 'minX-maxZ'
  | 'maxX-minZ'
  | 'maxX-maxZ';

const ZONE_RESIZE_HANDLES: ZoneResizeHandle[] = [
  'minX-minZ',
  'minZ',
  'maxX-minZ',
  'maxX',
  'maxX-maxZ',
  'maxZ',
  'minX-maxZ',
  'minX',
];

function getResizeHandlePosition(zone: FloorZone, handle: ZoneResizeHandle): [number, number, number] {
  const points = getZonePoints(zone);
  const [p0, p1, p2, p3] = points;
  let x = (zone.minX + zone.maxX) / 2;
  let z = (zone.minZ + zone.maxZ) / 2;
  if (handle === 'minX-minZ') [x, z] = p0;
  else if (handle === 'maxX-minZ') [x, z] = p1;
  else if (handle === 'maxX-maxZ') [x, z] = p2;
  else if (handle === 'minX-maxZ') [x, z] = p3;
  else if (handle === 'minZ') [x, z] = midpoint(p0, p1);
  else if (handle === 'maxX') [x, z] = midpoint(p1, p2);
  else if (handle === 'maxZ') [x, z] = midpoint(p2, p3);
  else if (handle === 'minX') [x, z] = midpoint(p3, p0);
  return [x, RESIZE_HANDLE_Y, z];
}

function midpoint(a: [number, number], b: [number, number]): [number, number] {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

function getZonePoints(zone: FloorZone): [number, number][] {
  if (Array.isArray(zone.points) && zone.points.length >= 3) {
    return zone.points.map((point) => [Number(point[0]), Number(point[1])] as [number, number]);
  }
  return [
    [zone.minX, zone.minZ],
    [zone.maxX, zone.minZ],
    [zone.maxX, zone.maxZ],
    [zone.minX, zone.maxZ],
  ];
}

function getPartPoints(part: FloorZonePart): [number, number][] {
  if (Array.isArray(part.points) && part.points.length >= 3) {
    return part.points.map((point) => [Number(point[0]), Number(point[1])] as [number, number]);
  }
  return [
    [part.minX, part.minZ],
    [part.maxX, part.minZ],
    [part.maxX, part.maxZ],
    [part.minX, part.maxZ],
  ];
}

function getZoneParts(zone: FloorZone): FloorZonePart[] {
  const parts = Array.isArray(zone.parts) ? zone.parts : [];
  if (parts.length) return parts;
  return [{
    minX: zone.minX,
    maxX: zone.maxX,
    minZ: zone.minZ,
    maxZ: zone.maxZ,
    points: Array.isArray(zone.points) && zone.points.length >= 3 ? getZonePoints(zone) : undefined,
  }];
}

function isAxisAlignedRect(part: FloorZonePart) {
  if (!Array.isArray(part.points) || part.points.length === 0) return true;
  const uniqueX = new Set(part.points.map(([x]) => Number(x).toFixed(6)));
  const uniqueZ = new Set(part.points.map(([, z]) => Number(z).toFixed(6)));
  return uniqueX.size <= 2 && uniqueZ.size <= 2;
}

function getNonOverlappingRectParts(parts: FloorZonePart[]): FloorZonePart[] {
  if (parts.length <= 1 || !parts.every(isAxisAlignedRect)) return parts;
  const xs = Array.from(new Set(parts.flatMap((part) => [part.minX, part.maxX]))).sort((a, b) => a - b);
  const zs = Array.from(new Set(parts.flatMap((part) => [part.minZ, part.maxZ]))).sort((a, b) => a - b);
  const cells: FloorZonePart[] = [];
  for (let xi = 0; xi < xs.length - 1; xi += 1) {
    for (let zi = 0; zi < zs.length - 1; zi += 1) {
      const minX = xs[xi];
      const maxX = xs[xi + 1];
      const minZ = zs[zi];
      const maxZ = zs[zi + 1];
      if (maxX - minX < 0.001 || maxZ - minZ < 0.001) continue;
      const cx = (minX + maxX) / 2;
      const cz = (minZ + maxZ) / 2;
      const inside = parts.some((part) =>
        cx >= part.minX - 0.001 &&
        cx <= part.maxX + 0.001 &&
        cz >= part.minZ - 0.001 &&
        cz <= part.maxZ + 0.001,
      );
      if (inside) cells.push({ minX, maxX, minZ, maxZ });
    }
  }
  return cells.length ? cells : parts;
}

function getZoneBounds(points: [number, number][]) {
  const xs = points.map((point) => point[0]);
  const zs = points.map((point) => point[1]);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minZ: Math.min(...zs),
    maxZ: Math.max(...zs),
  };
}

function resizeZoneByHandle(zone: FloorZone, handle: ZoneResizeHandle, x: number, z: number) {
  const points = getZonePoints(zone);
  const previousHandlePosition = getResizeHandlePosition(zone, handle);
  const dx = x - previousHandlePosition[0];
  const dz = z - previousHandlePosition[2];
  const nextPoints = points.map((point) => [...point] as [number, number]);

  if (handle === 'minX-minZ') nextPoints[0] = [x, z];
  else if (handle === 'maxX-minZ') nextPoints[1] = [x, z];
  else if (handle === 'maxX-maxZ') nextPoints[2] = [x, z];
  else if (handle === 'minX-maxZ') nextPoints[3] = [x, z];
  else if (handle === 'minZ') {
    nextPoints[0] = [nextPoints[0][0] + dx, nextPoints[0][1] + dz];
    nextPoints[1] = [nextPoints[1][0] + dx, nextPoints[1][1] + dz];
  } else if (handle === 'maxX') {
    nextPoints[1] = [nextPoints[1][0] + dx, nextPoints[1][1] + dz];
    nextPoints[2] = [nextPoints[2][0] + dx, nextPoints[2][1] + dz];
  } else if (handle === 'maxZ') {
    nextPoints[2] = [nextPoints[2][0] + dx, nextPoints[2][1] + dz];
    nextPoints[3] = [nextPoints[3][0] + dx, nextPoints[3][1] + dz];
  } else if (handle === 'minX') {
    nextPoints[3] = [nextPoints[3][0] + dx, nextPoints[3][1] + dz];
    nextPoints[0] = [nextPoints[0][0] + dx, nextPoints[0][1] + dz];
  }

  const bounds = getZoneBounds(nextPoints);
  if (!zone.parts?.length) return { ...bounds, points: nextPoints };

  const oldW = Math.max(0.001, zone.maxX - zone.minX);
  const oldD = Math.max(0.001, zone.maxZ - zone.minZ);
  const nextW = Math.max(0.001, bounds.maxX - bounds.minX);
  const nextD = Math.max(0.001, bounds.maxZ - bounds.minZ);
  const mapPoint = ([px, pz]: [number, number]): [number, number] => [
    bounds.minX + ((px - zone.minX) / oldW) * nextW,
    bounds.minZ + ((pz - zone.minZ) / oldD) * nextD,
  ];
  const parts = getZoneParts(zone).map((part) => {
    const partPoints = getPartPoints(part).map(mapPoint);
    return { ...getZoneBounds(partPoints), points: part.points ? partPoints : undefined };
  });
  return { ...bounds, points: undefined, parts };
}

function moveZoneByDelta(zone: FloorZone, dx: number, dz: number) {
  const points = getZonePoints(zone).map(([x, z]) => [x + dx, z + dz] as [number, number]);
  const parts = getZoneParts(zone).map((part) => ({
    minX: part.minX + dx,
    maxX: part.maxX + dx,
    minZ: part.minZ + dz,
    maxZ: part.maxZ + dz,
    points: Array.isArray(part.points)
      ? part.points.map(([x, z]) => [x + dx, z + dz] as [number, number])
      : undefined,
  }));
  const bounds = parts.length ? getZoneBounds(parts.flatMap(getPartPoints)) : getZoneBounds(points);
  return { ...bounds, points: zone.parts?.length ? undefined : points, parts: zone.parts?.length ? parts : undefined };
}

function ZoneMesh({
  zone,
  interactive,
  onDelete,
  onCreatePallet,
  onCreateBox,
  onCreateItem,
  onCreateCoil,
  onSelect,
  onResize,
}: {
  zone: FloorZone;
  interactive: boolean;
  onDelete: (id: string) => void;
  onCreatePallet: (position: [number, number]) => void;
  onCreateBox: (position: [number, number]) => void;
  onCreateItem: (position: [number, number]) => void;
  onCreateCoil: (position: [number, number]) => void;
  onSelect: (id: string, openInfo?: boolean) => void;
  onResize: (id: string, bounds: Partial<Pick<FloorZone, 'minX' | 'maxX' | 'minZ' | 'maxZ' | 'points' | 'parts'>>, saveUndo?: boolean) => void;
}) {
  const ref = useRef<Mesh>(null);
  const borderRef = useRef<Mesh>(null);
  const resizeHandleRef = useRef<ZoneResizeHandle | null>(null);
  const moveDragPointRef = useRef<[number, number] | null>(null);
  const moveBaselineRef = useRef<FloorZone | null>(null);
  const moveOffsetRef = useRef<[number, number]>([0, 0]);
  const previewGroupRef = useRef<Group>(null);
  const commitZoneMove = () => {
    const baseline = moveBaselineRef.current;
    const [dx, dz] = moveOffsetRef.current;
    moveBaselineRef.current = null;
    moveOffsetRef.current = [0, 0];
    if (baseline && Math.hypot(dx, dz) >= 0.001) onResize(baseline.id, moveZoneByDelta(baseline, dx, dz), true);
    previewGroupRef.current?.position.set(0, 0, 0);
  };
  const activePointerIdRef = useRef<number | null>(null);
  const capturedElementRef = useRef<Element | null>(null);
  const labelProbeRef = useRef(new Vector3());
  const labelVisibleRef = useRef(false);
  const [labelVisible, setLabelVisible] = useState(false);
  const { camera } = useThree();
  const selectedTool = useWarehouseStore((s) => s.selectedTool);
  const selectedItemId = useWarehouseStore((s) => s.selectedItemId);
  const selectedObjectType = useWarehouseStore((s) => s.selectedObjectType);
  const userLocationPickMode = useWarehouseStore((s) => s.userLocationPickMode);
  const setNavigationUserPosition = useWarehouseStore((s) => s.setNavigationUserPosition);
  const setObjectRotationDragging = useWarehouseStore((s) => s.setObjectRotationDragging);
  const vertexDrag = useRef<{ parts: FloorZonePart[]; part: number; vertex: number; start: [number, number]; origin: [number, number] } | null>(null);
  const vertexUndoSaved = useRef(false);
  const cx = (zone.minX + zone.maxX) / 2;
  const cz = (zone.minZ + zone.maxZ) / 2;
  const zoneParts = useMemo(() => nonOverlappingZoneParts(getZoneParts(zone)), [zone]);
  const zoneShapes = useMemo(() => {
    return zoneParts.map((part) => {
      const points = getPartPoints(part);
      const partCx = (part.minX + part.maxX) / 2;
      const partCz = (part.minZ + part.maxZ) / 2;
      const shape = new Shape();
      points.forEach(([x, z], index) => {
        const localX = x - partCx;
        const localY = -(z - partCz);
        if (index === 0) shape.moveTo(localX, localY);
        else shape.lineTo(localX, localY);
      });
      shape.closePath();
      return { key: `${part.minX}:${part.maxX}:${part.minZ}:${part.maxZ}:${points.length}`, shape, cx: partCx, cz: partCz };
    });
  }, [zoneParts]);
  const color = FLOOR_ZONE_COLORS[zone.kind];
  const label = FLOOR_ZONE_LABELS[zone.kind];
  const showResizeHandles = interactive && (selectedTool === 'zoneResize' || selectedTool === 'move') && selectedObjectType === 'zone' && selectedItemId === zone.id;
  const canDragZone = showResizeHandles;

  useFrame(() => {
    const distance = camera.position.distanceTo(labelProbeRef.current.set(cx, 0, cz));
    const nextVisible = labelVisibleRef.current
      ? distance < ZONE_LABEL_HIDE_DISTANCE
      : distance < ZONE_LABEL_SHOW_DISTANCE;
    if (nextVisible !== labelVisibleRef.current) {
      labelVisibleRef.current = nextVisible;
      setLabelVisible(nextVisible);
    }
  });

  useLayoutEffect(() => {
    for (const m of [ref.current, borderRef.current]) {
      if (!m) continue;
      if (interactive) {
        m.raycast = Mesh.prototype.raycast.bind(m);
      } else {
        m.raycast = () => {};
      }
    }
  }, [interactive]);

  useEffect(() => {
    const finishDrag = (event?: PointerEvent) => {
      if (event && activePointerIdRef.current !== event.pointerId) return;
      const pointerId = activePointerIdRef.current;
      const target = capturedElementRef.current;
      if (pointerId === null) return;
      commitZoneMove();
      resizeHandleRef.current = null;
      vertexDrag.current = null;
      moveDragPointRef.current = null;
      activePointerIdRef.current = null;
      capturedElementRef.current = null;
      setObjectRotationDragging(false);
      document.body.style.cursor = '';
      if (target?.hasPointerCapture?.(pointerId)) target.releasePointerCapture(pointerId);
    };
    const handleBlur = () => finishDrag();
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
      window.removeEventListener('blur', handleBlur);
      if (activePointerIdRef.current !== null) finishDrag();
    };
  }, [setObjectRotationDragging]);

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (userLocationPickMode) {
      setNavigationUserPosition([e.point.x, e.point.z]);
      toast.success('Точка «где я» сохранена');
      return;
    }
    if (selectedTool === 'delete') {
      onDelete(zone.id);
      return;
    }
    if (selectedTool === 'select') {
      onSelect(zone.id, false);
      return;
    }
    if (selectedTool === 'zoneResize') {
      onSelect(zone.id, false);
      return;
    }
    if (selectedTool === 'move') {
      handleShelfContentClick(`zone:${zone.id}`, e.nativeEvent, () => onSelect(zone.id, false), 'чтобы изменить размер зоны — потяните точки по краям');
      return;
    }
    if (zone.kind !== 'storage') {
      toast.error(selectedTool === 'coil' ? 'Бублик можно поставить только в зоне хранения' : 'Товар на пол можно поставить только в зоне хранения');
      return;
    }
    if (selectedTool === 'pallet') {
      onCreatePallet([e.point.x, e.point.z]);
      return;
    }
    if (selectedTool === 'box') {
      onCreateBox([e.point.x, e.point.z]);
      return;
    }
    if (selectedTool === 'item') {
      onCreateItem([e.point.x, e.point.z]);
      return;
    }
    if (selectedTool === 'coil') {
      onCreateCoil([e.point.x, e.point.z]);
    }
  };

  const handleResizePointerDown = (handle: ZoneResizeHandle) => (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    resizeHandleRef.current = handle;
    activePointerIdRef.current = e.pointerId;
    capturedElementRef.current = e.target as Element;
    setObjectRotationDragging(true);
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };

  const handleResizePointerMove = (e: ThreeEvent<PointerEvent>) => {
    const vertex = vertexDrag.current;
    if (vertex && activePointerIdRef.current === e.pointerId) {
      e.stopPropagation();
      if (!e.ray.intersectPlane(floorDragPlane, floorDragPoint)) return;
      const parts = vertex.parts.map((part, index) => {
        if (index !== vertex.part) return part;
        const points = getPartPoints(part).map((p, i): [number, number] => i === vertex.vertex
          ? [vertex.origin[0] + floorDragPoint.x - vertex.start[0], vertex.origin[1] + floorDragPoint.z - vertex.start[1]] : p);
        return { ...getZoneBounds(points), points };
      });
      onResize(zone.id, { ...getZoneBounds(parts.flatMap(getPartPoints)), points: undefined, parts }, !vertexUndoSaved.current);
      vertexUndoSaved.current = true;
      return;
    }
    const handle = resizeHandleRef.current;
    if (!handle || activePointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    if (!e.ray.intersectPlane(floorDragPlane, floorDragPoint)) return;
    onResize(zone.id, resizeZoneByHandle(zone, handle, floorDragPoint.x, floorDragPoint.z));
  };

  const handleResizePointerUp = (e: ThreeEvent<PointerEvent>) => {
    if ((!resizeHandleRef.current && !vertexDrag.current) || activePointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    // Apply the actual release position before ending the gesture. Pointer
    // moves can be coalesced, so the final sample is not always delivered.
    handleResizePointerMove(e);
    resizeHandleRef.current = null;
    vertexDrag.current = null;
    activePointerIdRef.current = null;
    capturedElementRef.current = null;
    setObjectRotationDragging(false);
    (e.target as Element).releasePointerCapture?.(e.pointerId);
  };

  const handleZonePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (!canDragZone || e.button !== 0) return;
    e.stopPropagation();
    moveDragPointRef.current = [e.point.x, e.point.z];
    moveBaselineRef.current = zone;
    moveOffsetRef.current = [0, 0];
    activePointerIdRef.current = e.pointerId;
    capturedElementRef.current = e.target as Element;
    setObjectRotationDragging(true);
    document.body.style.cursor = 'grabbing';
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };

  const handleZonePointerMove = (e: ThreeEvent<PointerEvent>) => {
    const previous = moveDragPointRef.current;
    if (!previous || activePointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    if (!e.ray.intersectPlane(floorDragPlane, floorDragPoint)) return;
    const dx = floorDragPoint.x - previous[0];
    const dz = floorDragPoint.z - previous[1];
    if (Math.abs(dx) < 0.001 && Math.abs(dz) < 0.001) return;
    moveOffsetRef.current = [dx, dz];
    previewGroupRef.current?.position.set(dx, 0, dz);
  };

  const handleZonePointerUp = (e: ThreeEvent<PointerEvent>) => {
    if (!moveDragPointRef.current || activePointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    if (e.ray.intersectPlane(floorDragPlane, floorDragPoint)) {
      moveOffsetRef.current = [floorDragPoint.x - moveDragPointRef.current[0], floorDragPoint.z - moveDragPointRef.current[1]];
    }
    commitZoneMove();
    moveDragPointRef.current = null;
    activePointerIdRef.current = null;
    capturedElementRef.current = null;
    setObjectRotationDragging(false);
    document.body.style.cursor = '';
    (e.target as Element).releasePointerCapture?.(e.pointerId);
  };

  return (
    <group ref={previewGroupRef}>
      {zoneShapes.map((part, index) => (
        <group key={index}>
          <mesh
            ref={index === 0 ? ref : undefined}
            position={[part.cx, ZONE_Y, part.cz]}
            rotation={[-Math.PI / 2, 0, 0]}
            onClick={interactive ? handleClick : undefined}
            onPointerDown={interactive ? handleZonePointerDown : undefined}
            onPointerMove={interactive ? handleZonePointerMove : undefined}
            onPointerUp={interactive ? handleZonePointerUp : undefined}
            onPointerCancel={interactive ? handleZonePointerUp : undefined}
            onPointerOver={() => {
              if (canDragZone) document.body.style.cursor = 'grab';
            }}
            onPointerOut={() => {
              if (!moveDragPointRef.current) document.body.style.cursor = '';
            }}
            renderOrder={1}
          >
            <shapeGeometry args={[part.shape]} />
            <meshStandardMaterial
              color={color}
              transparent
              opacity={0.34}
              depthWrite={false}
              roughness={0.9}
              metalness={0.05}
            />
          </mesh>
        </group>
      ))}
      {labelVisible && (
        <Html
          position={[cx, 0.14, cz]}
          center
          transform={false}
          zIndexRange={[20, 0]}
          style={{ pointerEvents: 'auto' }}
        >
          <div
            className="inline-flex items-center gap-1.5 whitespace-nowrap border border-white/90 bg-white/95 text-center font-['Inter'] font-black text-slate-950 shadow-[0_16px_36px_rgba(15,23,42,0.18)] backdrop-blur-md"
            style={{
              minWidth: 48,
              borderRadius: 999,
              padding: '3px 4px 3px 8px',
              fontSize: 11,
              lineHeight: 1,
              transform: 'scale(1)',
              transformOrigin: 'center',
            }}
          >
            <span>{label}</span>
            <button
              type="button"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onSelect(zone.id, true);
              }}
              className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-white text-slate-950 transition-colors hover:bg-slate-950 hover:text-white"
              title="Информация о зоне"
              aria-label={`Информация о зоне ${label}`}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 512 512"
                className="h-4 w-4 fill-current"
                aria-hidden="true"
              >
                <path d="M256 512A256 256 0 1 0 256 0a256 256 0 1 0 0 512zM216 336l24 0 0-64-24 0c-13.3 0-24-10.7-24-24s10.7-24 24-24l48 0c13.3 0 24 10.7 24 24l0 88 8 0c13.3 0 24 10.7 24 24s-10.7 24-24 24l-80 0c-13.3 0-24-10.7-24-24s10.7-24 24-24zm40-208a32 32 0 1 1 0 64 32 32 0 1 1 0-64z" />
              </svg>
            </button>
          </div>
        </Html>
      )}
      {showResizeHandles &&
        getZoneParts(zone).flatMap((part, partIndex) => getPartPoints(part).flatMap((point, vertexIndex, points) => [false, true].map((insert) => {
          const position = insert ? midpoint(point, points[(vertexIndex + 1) % points.length]) : point;
          return (
          <mesh
            key={`${partIndex}:${vertexIndex}:${insert}`}
            position={[position[0], RESIZE_HANDLE_Y, position[1]]}
            onPointerDown={(e) => {
              if (e.button !== 0 || !e.ray.intersectPlane(floorDragPlane, floorDragPoint)) return;
              e.stopPropagation();
              const parts = getZoneParts(zone).map((p) => ({ ...p, points: getPartPoints(p).map((v) => [...v] as [number, number]) }));
              const index = insert ? vertexIndex + 1 : vertexIndex;
              if (insert) parts[partIndex].points.splice(index, 0, position);
              vertexDrag.current = { parts, part: partIndex, vertex: index, start: [floorDragPoint.x, floorDragPoint.z], origin: position };
              vertexUndoSaved.current = insert;
              activePointerIdRef.current = e.pointerId;
              capturedElementRef.current = e.target as Element;
              setObjectRotationDragging(true);
              (e.target as Element).setPointerCapture?.(e.pointerId);
              if (insert) onResize(zone.id, { parts, points: undefined });
            }}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
            renderOrder={5}
          >
            <sphereGeometry args={[insert ? 0.18 : 0.25, 16, 12]} />
            <meshBasicMaterial color={insert ? '#ffffff' : '#0ea5e9'} depthTest={false} />
          </mesh>
        );
        }))) }
    </group>
  );
}

export const FloorZones = () => {
  const floorZones = useWarehouseStore((s) => s.floorZones);
  const activeRoomId = useWarehouseStore((s) => s.activeRoomId);
  const activeFloorIndex = useWarehouseStore((s) => s.activeFloorIndex);
  const selectedTool = useWarehouseStore((s) => s.selectedTool);
  const removeFloorZone = useWarehouseStore((s) => s.removeFloorZone);
  const addGroundPallet = useWarehouseStore((s) => s.addGroundPallet);
  const addGroundBox = useWarehouseStore((s) => s.addGroundBox);
  const addGroundItem = useWarehouseStore((s) => s.addGroundItem);
  const selectItem = useWarehouseStore((s) => s.selectItem);
  const resizeFloorZone = useWarehouseStore((s) => s.resizeFloorZone);
  const zoneDrawFirstCorner = useWarehouseStore((s) => s.zoneDrawFirstCorner);
  const zoneDrawCurrentPoint = useWarehouseStore((s) => s.zoneDrawCurrentPoint);
  const selectedZoneKind = useWarehouseStore((s) => s.selectedZoneKind);
  const canEditWarehouse = useCanEditWarehouse();
  const interactive = selectedTool === 'select' || (canEditWarehouse && ['move', 'delete', 'zoneResize', 'pallet', 'box', 'item', 'coil'].includes(selectedTool));
  const handleCreatePallet = (position: [number, number]) => {
    const createdId = addGroundPallet(position);
    if (createdId) {
      toast.success('Палета поставлена в зоне хранения');
    } else {
      toast.error('Палету на пол можно поставить только в зоне хранения');
    }
  };
  const handleCreateBox = (position: [number, number]) => {
    const createdId = addGroundBox(position);
    if (createdId) {
      toast.success('Коробка поставлена в зоне хранения');
    } else {
      toast.error('Коробку на пол можно поставить только в зоне хранения');
    }
  };
  const handleCreateItem = (position: [number, number]) => {
    const createdId = addGroundItem(position, 'product');
    if (createdId) {
      toast.success('Товар поставлен в зоне хранения');
    } else {
      toast.error('Товар на пол можно поставить только в зоне хранения');
    }
  };
  const handleCreateCoil = (position: [number, number]) => {
    const createdId = addGroundItem(position, 'coil');
    if (createdId) {
      toast.success('Бублик поставлен в зоне хранения');
    } else {
      toast.error('Бублик можно поставить только в зоне хранения');
    }
  };
  const preview =
    selectedTool === 'zone' && canEditWarehouse && zoneDrawFirstCorner && zoneDrawCurrentPoint
      ? {
          minX: Math.min(zoneDrawFirstCorner[0], zoneDrawCurrentPoint[0]),
          maxX: Math.max(zoneDrawFirstCorner[0], zoneDrawCurrentPoint[0]),
          minZ: Math.min(zoneDrawFirstCorner[1], zoneDrawCurrentPoint[1]),
          maxZ: Math.max(zoneDrawFirstCorner[1], zoneDrawCurrentPoint[1]),
        }
      : null;
  const previewW = preview ? preview.maxX - preview.minX : 0;
  const previewD = preview ? preview.maxZ - preview.minZ : 0;
  const previewColor = FLOOR_ZONE_COLORS[selectedZoneKind];
  const activeZones = useMemo(() => floorZones.filter((zone) => (zone.roomId ?? activeRoomId) === activeRoomId && (zone.floorIndex ?? 0) === activeFloorIndex), [floorZones, activeRoomId, activeFloorIndex]);

  return (
    <group>
      {floorZones
        .filter((zone) => (zone.roomId ?? activeRoomId) === activeRoomId && (zone.floorIndex ?? 0) === activeFloorIndex)
        .map((zone) => (
        <ZoneMesh
          key={zone.id}
          zone={zone}
          interactive={interactive}
          onDelete={removeFloorZone}
          onCreatePallet={handleCreatePallet}
          onCreateBox={handleCreateBox}
          onCreateItem={handleCreateItem}
          onCreateCoil={handleCreateCoil}
          onSelect={(id, openInfo) => selectItem(id, 'zone', openInfo)}
          onResize={resizeFloorZone}
        />
      ))}
      <ZoneConflictOverlay zones={activeZones} />
      {preview && previewW > 0.05 && previewD > 0.05 && (
        <group>
        <mesh
          position={[(preview.minX + preview.maxX) / 2, PREVIEW_Y, (preview.minZ + preview.maxZ) / 2]}
          rotation={[-Math.PI / 2, 0, 0]}
          renderOrder={3}
          raycast={() => {}}
        >
          <planeGeometry args={[previewW, previewD]} />
          <meshStandardMaterial color={previewColor} transparent opacity={0.18} depthWrite={false} />
        </mesh>
        <Line
          points={[
            [preview.minX, 0.06, preview.minZ], [preview.maxX, 0.06, preview.minZ],
            [preview.maxX, 0.06, preview.maxZ], [preview.minX, 0.06, preview.maxZ],
            [preview.minX, 0.06, preview.minZ],
          ]}
          color="#71869d" lineWidth={1.5} depthTest={false} raycast={() => {}}
        />
        <Line points={[[preview.minX, 0.06, preview.maxZ + 0.25], [preview.maxX, 0.06, preview.maxZ + 0.25]]}
          color="#71869d" lineWidth={1} dashed dashSize={0.12} gapSize={0.08} depthTest={false} raycast={() => {}} />
        <Line points={[[preview.maxX + 0.25, 0.06, preview.minZ], [preview.maxX + 0.25, 0.06, preview.maxZ]]}
          color="#71869d" lineWidth={1} dashed dashSize={0.12} gapSize={0.08} depthTest={false} raycast={() => {}} />
        {[
          { position: [(preview.minX + preview.maxX) / 2, 0.09, preview.maxZ + 0.25] as [number, number, number], value: previewW },
          { position: [preview.maxX + 0.25, 0.09, (preview.minZ + preview.maxZ) / 2] as [number, number, number], value: previewD },
        ].map((dimension, index) => (
          <Html key={index} position={dimension.position} center style={{ pointerEvents: 'none' }}>
            <span className="whitespace-nowrap rounded-md border border-slate-200 bg-white/95 px-2 py-1 text-xs font-medium tabular-nums text-slate-600 shadow-sm">
              {Math.round(dimension.value * 1000)} мм
            </span>
          </Html>
        ))}
        </group>
      )}
    </group>
  );
};
