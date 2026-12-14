import { Html } from '@react-three/drei';
import { ThreeEvent, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  getItemGridPos,
  getPalletRenderSize,
  getShelfLevelY,
  getShelfPalletSlotWidth,
  getShelfPalletSlotX,
  getShelfPalletSlotZ,
  getShelfTotalHeight,
  MIN_ITEM_DIM_M,
  PALLET_DEPTH_M,
  PALLET_H,
  type Box,
  type Pallet,
  type Shelf,
  type WarehouseItem,
  type WarehouseObjectType,
  type RotatableWarehouseObjectType,
  useWarehouseStore,
} from '@/store/warehouseStore';
import { useCanEditWarehouse } from '@/store/authStore';

const SHELF_BEAM_H = 0.06;

type RotatableType = RotatableWarehouseObjectType;

function rotateXZ(x: number, z: number, rotation: number): [number, number] {
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  return [x * c + z * s, -x * s + z * c];
}

function shelfLocalToWorld(shelf: Shelf, x: number, y: number, z: number): [number, number, number] {
  const [rx, rz] = rotateXZ(x, z, shelf.rotation);
  return [shelf.position[0] + rx, shelf.position[1] + y, shelf.position[2] + rz];
}

function getPalletCenter(pallet: Pallet, shelves: Shelf[]): [number, number, number] | null {
  if (pallet.groundPosition) return [pallet.groundPosition[0], 0.12, pallet.groundPosition[1]];
  if (!pallet.shelfId) return null;
  const shelf = shelves.find((s) => s.id === pallet.shelfId);
  if (!shelf) return null;
  const slotW = getShelfPalletSlotWidth(shelf);
  const size = getPalletRenderSize(pallet, shelf, slotW);
  return shelfLocalToWorld(
    shelf,
    getShelfPalletSlotX(shelf, pallet.position),
    getShelfLevelY(shelf, pallet.shelfLevel) + SHELF_BEAM_H / 2 + size.sizeH / 2,
    getShelfPalletSlotZ(shelf, pallet.position),
  );
}

function getBoxCenter(box: Box, shelves: Shelf[], pallets: Pallet[]): [number, number, number] | null {
  if (box.groundPosition) return [box.groundPosition[0], 0.12, box.groundPosition[1]];
  if (!box.shelfId) {
    const parentPallet = box.parentPalletId ? pallets.find((p) => p.id === box.parentPalletId) : null;
    return parentPallet ? getPalletCenter(parentPallet, shelves) : null;
  }
  const shelf = shelves.find((s) => s.id === box.shelfId);
  if (!shelf) return null;
  const parentPallet = box.parentPalletId ? pallets.find((p) => p.id === box.parentPalletId) : null;
  const levelY = getShelfLevelY(shelf, box.shelfLevel) + SHELF_BEAM_H / 2;
  const parentSlot = parentPallet?.position ?? box.position;
  const parentSize = parentPallet ? getPalletRenderSize(parentPallet, shelf, getShelfPalletSlotWidth(shelf)) : null;
  return shelfLocalToWorld(
    shelf,
    getShelfPalletSlotX(shelf, parentSlot),
    levelY + (parentSize?.sizeH ?? 0) + box.sizeH / 2,
    getShelfPalletSlotZ(shelf, parentSlot),
  );
}

function getItemCenter(item: WarehouseItem, shelves: Shelf[], pallets: Pallet[], boxes: Box[], items: WarehouseItem[]): [number, number, number] | null {
  if (item.groundPosition) return [item.groundPosition[0], 0.12, item.groundPosition[1]];
  if (item.boxId) {
    const box = boxes.find((b) => b.id === item.boxId);
    return box ? getBoxCenter(box, shelves, pallets) : null;
  }
  if (item.palletId) {
    const pallet = pallets.find((p) => p.id === item.palletId);
    if (!pallet) return null;
    const palletCenter = getPalletCenter(pallet, shelves);
    if (!palletCenter) return null;
    const shelf = pallet.shelfId ? shelves.find((s) => s.id === pallet.shelfId) : null;
    const slotW = shelf ? getShelfPalletSlotWidth(shelf) : undefined;
    const palletSize = getPalletRenderSize(pallet, shelf, slotW);
    const layerItems = items.filter((i) => i.palletId === pallet.id && i.layer === item.layer).sort((a, b) => a.position - b.position);
    const itemIdx = Math.max(0, layerItems.findIndex((i) => i.id === item.id));
    const local = getItemGridPos(itemIdx, Math.max(1, layerItems.length), palletSize.sizeW, palletSize.sizeD);
    const [px, pz] = rotateXZ(local.x, local.z, pallet.rotation ?? 0);
    const shelfRotation = shelf?.rotation ?? 0;
    const [sx, sz] = rotateXZ(px, pz, shelfRotation);
    return [palletCenter[0] + sx, palletCenter[1] + PALLET_H + item.sizeH / 2, palletCenter[2] + sz];
  }
  if (item.shelfId) {
    const shelf = shelves.find((s) => s.id === item.shelfId);
    if (!shelf) return null;
    return shelfLocalToWorld(
      shelf,
      getShelfPalletSlotX(shelf, item.shelfSlot ?? 0),
      getShelfLevelY(shelf, item.shelfLevel ?? 0) + SHELF_BEAM_H / 2 + item.sizeH / 2,
      getShelfPalletSlotZ(shelf, item.shelfSlot ?? 0),
    );
  }
  return null;
}

function getRotationValue(type: RotatableType, id: string, shelves: Shelf[], pallets: Pallet[], boxes: Box[], items: WarehouseItem[], sceneObjects: { id: string; rotation: number }[]) {
  if (type === 'shelf') return shelves.find((s) => s.id === id)?.rotation ?? 0;
  if (type === 'pallet') return pallets.find((p) => p.id === id)?.rotation ?? 0;
  if (type === 'box') return boxes.find((b) => b.id === id)?.rotation ?? 0;
  if (type === 'item') return items.find((i) => i.id === id)?.rotation ?? 0;
  return sceneObjects.find((object) => object.id === id)?.rotation ?? 0;
}

export function RotationGizmo() {
  const canEditWarehouse = useCanEditWarehouse();
  const shelves = useWarehouseStore((s) => s.shelves);
  const pallets = useWarehouseStore((s) => s.pallets);
  const boxes = useWarehouseStore((s) => s.boxes);
  const items = useWarehouseStore((s) => s.items);
  const sceneObjects = useWarehouseStore((s) => s.sceneObjects);
  const selectedTool = useWarehouseStore((s) => s.selectedTool);
  const selectedShelfId = useWarehouseStore((s) => s.selectedShelfId);
  const selectedItemId = useWarehouseStore((s) => s.selectedItemId);
  const selectedObjectType = useWarehouseStore((s) => s.selectedObjectType);
  const setObjectRotation = useWarehouseStore((s) => s.setObjectRotation);
  const setObjectRotationDragging = useWarehouseStore((s) => s.setObjectRotationDragging);
  const { gl } = useThree();
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{
    id: string;
    type: RotatableType;
    center: [number, number, number];
    startAngle: number;
    startRotation: number;
    undoSaved: boolean;
  } | null>(null);
  const dragPlaneRef = useRef(new THREE.Plane());
  const dragPointRef = useRef(new THREE.Vector3());

  useEffect(() => {
    return () => {
      setObjectRotationDragging(false);
      gl.domElement.style.cursor = '';
    };
  }, [gl.domElement, setObjectRotationDragging]);

  const selected = useMemo(() => {
    const selectedType =
      selectedObjectType && selectedObjectType !== 'zone' && selectedObjectType !== 'shelfLevel' && selectedObjectType !== 'shelfSlot'
        ? selectedObjectType
        : null;
    const id = selectedType ? selectedItemId : selectedShelfId;
    const type = selectedType ? selectedType : selectedShelfId ? 'shelf' : null;
    if (!canEditWarehouse || selectedTool !== 'move' || !id || !type) return null;
    let center: [number, number, number] | null = null;
    let radius = 1.25;
    if (type === 'shelf') {
      const shelf = shelves.find((s) => s.id === id);
      if (shelf) {
        center = [shelf.position[0], shelf.position[1] + getShelfTotalHeight(shelf) + 0.22, shelf.position[2]];
        radius = Math.max(1.4, Math.max(shelf.width, shelf.depth) / 2 + 0.55);
      }
    } else if (type === 'pallet') {
      const pallet = pallets.find((p) => p.id === id);
      if (pallet) {
        center = getPalletCenter(pallet, shelves);
        if (center) center = [center[0], center[1] + (pallet.sizeH ?? PALLET_H) / 2 + 0.18, center[2]];
        radius = Math.max(0.75, Math.max(pallet.sizeW ?? 0.8, pallet.sizeD ?? 1.2) / 2 + 0.35);
      }
    } else if (type === 'box') {
      const box = boxes.find((b) => b.id === id);
      if (box) {
        center = getBoxCenter(box, shelves, pallets);
        if (center) center = [center[0], center[1] + box.sizeH / 2 + 0.18, center[2]];
        radius = Math.max(0.65, Math.max(box.sizeW, box.sizeD) / 2 + 0.35);
      }
    } else if (type === 'item') {
      const item = items.find((i) => i.id === id);
      if (item) {
        center = getItemCenter(item, shelves, pallets, boxes, items);
        if (center) center = [center[0], center[1] + Math.max(item.sizeH, MIN_ITEM_DIM_M) / 2 + 0.18, center[2]];
        radius = Math.max(0.55, Math.max(item.sizeW, item.sizeD, MIN_ITEM_DIM_M) / 2 + 0.35);
      }
    } else {
      const object = sceneObjects.find((o) => o.id === id);
      if (object) {
        center = [object.position[0], object.position[1] + Math.max(0.2, object.scale[1]) + 0.22, object.position[2]];
        radius = Math.max(1.05, Math.max(object.scale[0], object.scale[2]) * 1.35);
      }
    }
    if (!center) return null;
    return {
      id,
      type,
      center,
      radius,
      rotation: getRotationValue(type, id, shelves, pallets, boxes, items, sceneObjects),
    };
  }, [boxes, canEditWarehouse, items, pallets, sceneObjects, selectedItemId, selectedObjectType, selectedShelfId, selectedTool, shelves]);

  if (!selected) return null;

  const angleFromPoint = (point: THREE.Vector3, center: [number, number, number]) => Math.atan2(point.z - center[2], point.x - center[0]);
  const angleFromEvent = (e: ThreeEvent<PointerEvent>, center: [number, number, number]) => {
    dragPlaneRef.current.setFromNormalAndCoplanarPoint(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(center[0], center[1], center[2]),
    );
    const point = e.ray.intersectPlane(dragPlaneRef.current, dragPointRef.current);
    return angleFromPoint(point ?? e.point, center);
  };
  const capturePointer = (target: EventTarget, pointerId: number) => {
    (target as unknown as { setPointerCapture?: (id: number) => void }).setPointerCapture?.(pointerId);
  };
  const releasePointer = (target: EventTarget, pointerId: number) => {
    const pointerTarget = target as unknown as {
      hasPointerCapture?: (id: number) => boolean;
      releasePointerCapture?: (id: number) => void;
    };
    if (!pointerTarget.hasPointerCapture || pointerTarget.hasPointerCapture(pointerId)) {
      pointerTarget.releasePointerCapture?.(pointerId);
    }
  };

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    capturePointer(e.target, e.pointerId);
    const startAngle = angleFromEvent(e, selected.center);
    dragRef.current = {
      id: selected.id,
      type: selected.type,
      center: selected.center,
      startAngle,
      startRotation: selected.rotation,
      undoSaved: false,
    };
    setObjectRotationDragging(true);
    setDragging(true);
    gl.domElement.style.cursor = 'grabbing';
  };

  const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
    if (!dragRef.current) return;
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    const next = dragRef.current.startRotation - (angleFromEvent(e, dragRef.current.center) - dragRef.current.startAngle);
    if (!dragRef.current.undoSaved && Math.abs(next - dragRef.current.startRotation) < Math.PI / 180) return;
    setObjectRotation(dragRef.current.id, dragRef.current.type, next, !dragRef.current.undoSaved);
    dragRef.current.undoSaved = true;
  };

  const finishDrag = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    releasePointer(e.target, e.pointerId);
    dragRef.current = null;
    setObjectRotationDragging(false);
    setDragging(false);
    gl.domElement.style.cursor = '';
  };

  const handleX = Math.cos(-selected.rotation) * selected.radius;
  const handleZ = Math.sin(-selected.rotation) * selected.radius;

  return (
    <group position={selected.center}>
      <mesh
        rotation={[Math.PI / 2, 0, 0]}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onPointerOver={(e) => {
          e.stopPropagation();
          gl.domElement.style.cursor = 'grab';
        }}
        onPointerOut={() => {
          if (!dragging) gl.domElement.style.cursor = '';
        }}
      >
        <torusGeometry args={[selected.radius, 0.06, 12, 96]} />
        <meshBasicMaterial color={dragging ? '#f59e0b' : '#2563eb'} transparent opacity={0.72} depthWrite={false} />
      </mesh>
      <mesh
        position={[handleX, 0.01, handleZ]}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
      >
        <sphereGeometry args={[0.13, 20, 12]} />
        <meshBasicMaterial color="#f59e0b" depthWrite={false} />
      </mesh>
      <Html center position={[0, 0.28, selected.radius + 0.28]} distanceFactor={8} style={{ pointerEvents: 'none' }}>
        <div className="rounded-full border border-white/30 bg-slate-950/85 px-2 py-1 text-[10px] font-bold text-white shadow-lg">
          {Math.round((((selected.rotation % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) * 180 / Math.PI)}°
        </div>
      </Html>
    </group>
  );
}
