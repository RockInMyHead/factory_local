import { memo, useCallback, useEffect, useRef, useMemo, useState } from 'react';
import { sameRecords } from './scenePerformance';
import {
  Box,
  Pallet,
  Shelf,
  WarehouseItem,
  useWarehouseStore,
  BEAM_SIDE_MARGIN_M,
  PALLET_DEPTH_M,
  PALLET_H,
  getItemGridPos,
  getShelfLevelPalletSlotWidth,
  getShelfLevelPalletSlotDepth,
  getShelfLevelPalletSlotX,
  getShelfLevelPalletSlotZ,
  getShelfLevelSlotCount,
  getPalletRenderSize,
  RACK_SPECS,
  MIN_ITEM_DIM_M,
  buildShelfItemTargetId,
  getShelfLevelY,
  getShelfTotalHeight,
} from '@/store/warehouseStore';
import { canUser, useAuthStore, useCanEditWarehouse } from '@/store/authStore';
import { ThreeEvent, useThree } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import { Group } from 'three';
import * as THREE from 'three';
import { toast } from 'sonner';
import { BoxMesh } from './BoxMesh';
import { createAutoMoveTask } from '@/lib/taskApi';
import { putWarehouseState } from '@/hooks/useWarehouseSync';
import { PalletModel } from './PalletModel';
import { layoutPalletBoxes } from './palletBoxLayout';
import { palletCargoHeight } from '@/store/warehouseCopyPlacement';
import { DragProjectionGuide } from './DragProjectionGuide';
import { usePlacementAssist } from './placementAssist';
import { snapWarehouseDrag } from './dragSnap';
import { groundSnapRadius } from './dragScreenSnap';
import { createDragProjection } from './dragProjection';
import { handleShelfContentClick } from './shelfContentClick';

interface ShelfMeshProps {
  shelf: Shelf;
  pallets: Pallet[];
  boxes: Box[];
  items: WarehouseItem[];
}

const SHELF_BEAM_H = 0.06;
const POST_SIZE = 0.08;
const ITEM_RENDER_GAP = 0.002;

const shelfDragPoint = new THREE.Vector3();

export const ShelfMesh = memo(({ shelf, pallets, boxes, items }: ShelfMeshProps) => {
  const { camera, gl } = useThree();
  const groupRef = useRef<Group>(null);
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const canEditWarehouse = useCanEditWarehouse();
  const selectedTool = useWarehouseStore((s) => s.selectedTool);
  const isSelected = useWarehouseStore((s) => s.selectedShelfId === shelf.id);
  const selectedItemId = useWarehouseStore((s) => s.selectedItemId);
  const selectedObjectType = useWarehouseStore((s) => s.selectedObjectType);
  const highlightedItemId = useWarehouseStore((s) => s.highlightedItemId);
  const highlightedObjectType = useWarehouseStore((s) => s.highlightedObjectType);
  const selectShelf = useWarehouseStore((s) => s.selectShelf);
  const selectItem = useWarehouseStore((s) => s.selectItem);
  const removeShelf = useWarehouseStore((s) => s.removeShelf);
  const removePallet = useWarehouseStore((s) => s.removePallet);
  const removeBox = useWarehouseStore((s) => s.removeBox);
  const removeItem = useWarehouseStore((s) => s.removeItem);
  const addPallet = useWarehouseStore((s) => s.addPallet);
  const addBox = useWarehouseStore((s) => s.addBox);
  const addBoxToPallet = useWarehouseStore((s) => s.addBoxToPallet);
  const openAddItemDialog = useWarehouseStore((s) => s.openAddItemDialog);
  const setShelfPosition = useWarehouseStore((s) => s.setShelfPosition);
  const setObjectRotationDragging = useWarehouseStore((s) => s.setObjectRotationDragging);
  const [dragOrigin, setDragOrigin] = useState<[number, number] | null>(null);
  const [dragGuides, setDragGuides] = useState<ReturnType<typeof snapWarehouseDrag>['guides']>([]);
  const dragGuidesRef = useRef<ReturnType<typeof snapWarehouseDrag>['guides']>([]);
  const dragRef = useRef<{
    pointerId: number;
    project: ReturnType<typeof createDragProjection>;
    captureTarget?: {
      hasPointerCapture?: (pointerId: number) => boolean;
      releasePointerCapture?: (pointerId: number) => void;
    };
    offsetX: number;
    offsetZ: number;
    startClientX: number;
    startClientY: number;
    moved: boolean;
    undoSaved: boolean;
  } | null>(null);
  const dragListenerCleanupRef = useRef<(() => void) | null>(null);
  const suppressShelfClickRef = useRef(false);
  const showQrAddress = useWarehouseStore((s) => s.itemInfoOpen && (
    s.selectedObjectType === 'shelfLevel' || s.selectedObjectType === 'shelfSlot'
  ));
  const isQrLevel = (level: number) => showQrAddress && selectedObjectType === 'shelfLevel' &&
    selectedItemId === `shelf-level:${shelf.id}:${level}`;
  const focusedObjectType = selectedObjectType || highlightedObjectType;
  const focusedItemId = focusedObjectType === 'item' ? selectedItemId || highlightedItemId : null;
  const focusMode = showQrAddress || (highlightedObjectType === 'pallet' && Boolean(highlightedItemId));
  const canDragShelf = canEditWarehouse && selectedTool === 'move';
  const canCreateAutoTasks = Boolean(token && user && canUser(user, 'manage_employees'));

  useEffect(() => () => {
    dragListenerCleanupRef.current?.();
    if (dragRef.current) setObjectRotationDragging(false);
    dragRef.current = null;
    document.body.style.cursor = '';
  }, [setObjectRotationDragging]);

  const handleShelfPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (!canDragShelf || e.button !== 0) return;
    const project = createDragProjection(camera, gl.domElement, e.point.y);
    const point = project(e.nativeEvent.clientX, e.nativeEvent.clientY);
    if (!point) return;
    shelfDragPoint.copy(point);
    e.nativeEvent.preventDefault();
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    selectShelf(shelf.id);
    dragRef.current = {
      pointerId: e.pointerId,
      project,
      captureTarget: e.target as unknown as {
        hasPointerCapture?: (pointerId: number) => boolean;
        releasePointerCapture?: (pointerId: number) => void;
      },
      offsetX: shelf.position[0] - shelfDragPoint.x,
      offsetZ: shelf.position[2] - shelfDragPoint.z,
      startClientX: e.nativeEvent.clientX,
      startClientY: e.nativeEvent.clientY,
      moved: false,
      undoSaved: false,
    };
    const onPointerEnd = (event: PointerEvent) => endShelfDrag(event.pointerId);
    const onBlur = () => {
      if (dragRef.current) endShelfDrag(dragRef.current.pointerId);
    };
    window.addEventListener('pointerup', onPointerEnd, true);
    window.addEventListener('pointercancel', onPointerEnd, true);
    window.addEventListener('blur', onBlur);
    dragListenerCleanupRef.current = () => {
      window.removeEventListener('pointerup', onPointerEnd, true);
      window.removeEventListener('pointercancel', onPointerEnd, true);
      window.removeEventListener('blur', onBlur);
    };
    setDragOrigin([shelf.position[0], shelf.position[2]]);
    setObjectRotationDragging(true);
    document.body.style.cursor = 'grabbing';
    (e.target as unknown as { setPointerCapture?: (pointerId: number) => void }).setPointerCapture?.(e.pointerId);
  };

  const handleShelfPointerMove = (e: ThreeEvent<PointerEvent>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const point = drag.project(e.nativeEvent.clientX, e.nativeEvent.clientY);
    if (!point) return;
    shelfDragPoint.copy(point);
    e.nativeEvent.preventDefault();
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    if (!drag.moved && Math.hypot(e.nativeEvent.clientX - drag.startClientX, e.nativeEvent.clientY - drag.startClientY) >= 5) {
      drag.moved = true;
      suppressShelfClickRef.current = true;
    }
    if (!drag.moved) return;
    const state = useWarehouseStore.getState();
    const currentShelfPosition = state.shelves.find((row) => row.id === shelf.id)?.position ?? shelf.position;
    const snap = snapWarehouseDrag({
      movingId: shelf.id,
      raw: [shelfDragPoint.x + drag.offsetX, shelfDragPoint.z + drag.offsetZ],
      width: shelf.width,
      depth: shelf.depth,
      rotation: shelf.rotation,
      roomId: shelf.roomId ?? state.activeRoomId,
      floorIndex: shelf.floorIndex ?? state.activeFloorIndex,
      shelves: state.shelves,
      sceneObjects: state.sceneObjects,
      pallets: state.pallets,
      boxes: state.boxes,
      items: state.items,
      disableSnap: e.nativeEvent.altKey || !usePlacementAssist.getState().enabled,
      movementStep: 0.001,
      snapRadius: groundSnapRadius(camera, gl.domElement, [shelfDragPoint.x + drag.offsetX, shelfDragPoint.z + drag.offsetZ]),
      previousGuides: dragGuidesRef.current,
      from: [currentShelfPosition[0], currentShelfPosition[2]],
      blockWalls: true,
      allowWallTransfer: true,
    });
    dragGuidesRef.current = snap.guides;
    setDragGuides(snap.guides);
    const changed = setShelfPosition(shelf.id, snap.position, !drag.undoSaved);
    if (changed) drag.undoSaved = true;
  };

  const endShelfDrag = useCallback((pointerId: number) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== pointerId) return;
    dragListenerCleanupRef.current?.();
    dragListenerCleanupRef.current = null;
    const target = drag.captureTarget;
    if (target && (!target.hasPointerCapture || target.hasPointerCapture(pointerId))) target.releasePointerCapture?.(pointerId);
    dragRef.current = null;
    setDragOrigin(null);
    dragGuidesRef.current = [];
    setDragGuides([]);
    setObjectRotationDragging(false);
    document.body.style.cursor = '';
    if (drag.moved) {
      window.setTimeout(() => { suppressShelfClickRef.current = false; }, 0);
    }
  }, [setObjectRotationDragging]);

  const finishShelfDrag = (e: ThreeEvent<PointerEvent>) => {
    e.nativeEvent.preventDefault();
    e.stopPropagation();
    endShelfDrag(e.pointerId);
  };

  const dragPointerHandlers = canDragShelf ? {
    onPointerDown: handleShelfPointerDown,
    onPointerMove: handleShelfPointerMove,
    onPointerUp: finishShelfDrag,
    onPointerCancel: finishShelfDrag,
    onPointerOver: () => { if (!dragRef.current) document.body.style.cursor = 'grab'; },
    onPointerOut: () => { if (!dragRef.current) document.body.style.cursor = ''; },
  } : {};

  const rack = RACK_SPECS[shelf.rackType];
  const tiers = shelf.beamTiers;
  const shelfDepth = shelf.depth ?? PALLET_DEPTH_M;
  const postInsetX = Math.max(0, shelf.width / 2 - POST_SIZE / 2);
  const postInsetZ = Math.max(0, shelfDepth / 2 - POST_SIZE / 2);

  const confirmRemoveShelf = () => {
    const shelfPalletIds = new Set(pallets.map((pallet) => pallet.id));
    const shelfBoxIds = new Set(boxes.map((box) => box.id));
    const shelfItems = items.filter(
      (item) =>
        item.shelfId === shelf.id ||
        (item.palletId && shelfPalletIds.has(item.palletId)) ||
        (item.boxId && shelfBoxIds.has(item.boxId)),
    );
    const confirmed = window.confirm(
      `Удалить ${shelf.name || 'стеллаж'}?\n\nВместе со стеллажом удалятся:\n- палеты: ${pallets.length}\n- коробки: ${boxes.length}\n- товары: ${shelfItems.length}`,
    );
    if (confirmed) removeShelf(shelf.id);
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (selectedTool === 'select' || selectedTool === 'move' || selectedTool === 'rotate') selectShelf(shelf.id);
    else if (selectedTool === 'delete' && canEditWarehouse) confirmRemoveShelf();
  };

  const handleShelfClick = (level: number, slot?: number) => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (suppressShelfClickRef.current) return;
    if (selectedTool === 'delete' && canEditWarehouse) { confirmRemoveShelf(); return; }
    if (!canEditWarehouse) {
      if (selectedTool === 'select' || selectedTool === 'move' || selectedTool === 'rotate') selectShelf(shelf.id);
      return;
    }
    if (selectedTool === 'rotate') {
      selectShelf(shelf.id);
      return;
    }
    if (selectedTool === 'move') {
      selectShelf(shelf.id);
      return;
    }
    if (selectedTool === 'pallet') addPallet(shelf.id, level, slot);
    else if (selectedTool === 'box') {
      const boxName = `Коробка ${boxes.length + 1}`;
      const createdBoxId = addBox(shelf.id, level);
      if (createdBoxId && canCreateAutoTasks && token) {
        void putWarehouseState(token)
          .then(() =>
            createAutoMoveTask(token, {
              objectType: 'box',
              objectId: createdBoxId,
              objectName: boxName,
              sourceQrId: boxName,
              target: {
                shelfId: shelf.id,
                shelfLevel: level,
                shelfSlot: slot ?? 0,
                label: `${shelf.name || 'Стеллаж'}, ярус ${level + 1}, ячейка ${(slot ?? 0) + 1}`,
                qrId: shelf.name,
              },
            }),
          )
          .then(() => toast.success('Сотруднику назначена задача на перенос коробки'))
          .catch((err) => {
            console.error('Не удалось сохранить коробку перед созданием задачи', err);
            toast.error('Коробка добавлена, но задачу создать не удалось: склад не сохранился');
          });
      }
    }
    else if (selectedTool === 'item') openAddItemDialog(buildShelfItemTargetId(shelf.id, level, slot ?? 0));
    else if (selectedTool === 'select') {
      if (slot !== undefined) selectItem(`shelf-slot:${shelf.id}:${level}:${slot}`, 'shelfSlot', true);
      else selectItem(`shelf-level:${shelf.id}:${level}`, 'shelfLevel', true);
    }
  };

  const handlePalletClick = (palletId: string) => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (selectedTool === 'box' && canEditWarehouse) {
      const pallet = pallets.find((candidate) => candidate.id === palletId);
      const boxName = `Коробка ${boxes.length + 1}`;
      const createdBoxId = addBoxToPallet(palletId);
      if (createdBoxId && canCreateAutoTasks && token && pallet) {
        void putWarehouseState(token)
          .then(() =>
            createAutoMoveTask(token, {
              objectType: 'box',
              objectId: createdBoxId,
              objectName: boxName,
              sourceQrId: boxName,
              target: {
                palletId: pallet.id,
                label: `${shelf.name || 'Стеллаж'}, ярус ${pallet.shelfLevel + 1}, палета ${pallet.name}`,
                qrId: pallet.name,
              },
            }),
          )
          .then(() => toast.success('Сотруднику назначена задача на перенос коробки'))
          .catch((err) => {
            console.error('Не удалось сохранить коробку перед созданием задачи', err);
            toast.error('Коробка добавлена, но задачу создать не удалось: склад не сохранился');
          });
      }
    }
    else if (selectedTool === 'item' && canEditWarehouse) openAddItemDialog(palletId);
    else if (selectedTool === 'delete' && canEditWarehouse) removePallet(palletId);
    else if (selectedTool === 'select' || selectedTool === 'move' || selectedTool === 'rotate') handleShelfContentClick(palletId, e.nativeEvent, () => selectItem(palletId, 'pallet'));
  };

  const handleItemClick = (id: string) => (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (selectedTool === 'select' || selectedTool === 'move' || selectedTool === 'rotate') handleShelfContentClick(id, e.nativeEvent, () => selectItem(id));
    else if (selectedTool === 'delete' && canEditWarehouse) removeItem(id);
    else if (selectedTool === 'item' && canEditWarehouse) {
      const found = items.find((i) => i.id === id);
      if (found?.shelfId && !found.boxId && !found.palletId) {
        openAddItemDialog(buildShelfItemTargetId(found.shelfId, found.shelfLevel ?? 0, found.shelfSlot ?? 0));
      } else if (found) openAddItemDialog(found.boxId || found.palletId!);
    }
  };

  const postColor = focusMode ? '#94a3b8' : isSelected ? '#3b82f6' : rack.postColor;
  const shelfColor = focusMode ? '#cbd5e1' : isSelected ? '#2563eb' : rack.beamAccent;

  const palletsByLevel = useMemo(() => {
    const map = new Map<number, Pallet[]>();
    pallets.forEach((p) => {
      const arr = map.get(p.shelfLevel) || [];
      arr.push(p);
      map.set(p.shelfLevel, arr);
    });
    map.forEach((arr) => arr.sort((a, b) => a.position - b.position));
    return map;
  }, [pallets]);

  const boxesByLevel = useMemo(() => {
    const map = new Map<number, Box[]>();
    boxes.forEach((b) => {
      const arr = map.get(b.shelfLevel) || [];
      arr.push(b);
      map.set(b.shelfLevel, arr);
    });
    map.forEach((arr) => arr.sort((a, b) => a.position - b.position));
    return map;
  }, [boxes]);

  const directItemsByLevel = useMemo(() => {
    const map = new Map<number, WarehouseItem[]>();
    items
      .filter((item) => !item.palletId && !item.boxId && item.shelfId === shelf.id)
      .forEach((item) => {
        const level = item.shelfLevel ?? 0;
        const arr = map.get(level) || [];
        arr.push(item);
        map.set(level, arr);
      });
    map.forEach((arr) => arr.sort((a, b) => (a.shelfSlot ?? 0) - (b.shelfSlot ?? 0) || a.layer - b.layer || a.position - b.position));
    return map;
  }, [items, shelf.id]);

  const totalHeight = getShelfTotalHeight(shelf);

  return (<>
    {dragOrigin && <DragProjectionGuide to={[shelf.position[0], shelf.position[2]]} floorY={shelf.position[1]} width={shelf.width} depth={shelfDepth} rotation={shelf.rotation} guides={dragGuides} />}
    <group
      ref={groupRef}
      position={shelf.position}
      rotation={[0, shelf.rotation, 0]}
      onClick={handleClick}
    >
      {/* Posts */}
      {[
        [-postInsetX, postInsetZ],
        [postInsetX, postInsetZ],
        [-postInsetX, -postInsetZ],
        [postInsetX, -postInsetZ],
      ].map(([x, z], i) => (
        <mesh
          key={`post-${i}`}
          position={[x, totalHeight / 2, z]}
          castShadow
          {...dragPointerHandlers}
          onClick={(e) => { e.stopPropagation(); if (suppressShelfClickRef.current) return; if (selectedTool === 'delete' && canEditWarehouse) confirmRemoveShelf(); else if (selectedTool === 'select' || selectedTool === 'move' || selectedTool === 'rotate') selectShelf(shelf.id); }}
        >
          <boxGeometry args={[POST_SIZE, totalHeight, POST_SIZE]} />
          <meshStandardMaterial color={selectedTool === 'delete' ? '#ef4444' : postColor} metalness={0.12} roughness={0.42} />
        </mesh>
      ))}

      {/* Beams (ярусы) */}
      {Array.from({ length: tiers }).map((_, level) => (
        <mesh
          key={`beam-${level}`}
          position={[0, getShelfLevelY(shelf, level), 0]}
          castShadow
          receiveShadow
          {...dragPointerHandlers}
          onClick={handleShelfClick(level)}
        >
          <boxGeometry args={[shelf.width, SHELF_BEAM_H, shelfDepth]} />
          <meshStandardMaterial color={isQrLevel(level) ? "#38bdf8" : shelfColor} emissive={isQrLevel(level) ? "#0369a1" : "#000000"} emissiveIntensity={0.65} metalness={0.08} roughness={0.52} />
        </mesh>
      ))}

      {/* Палеты + товары */}
      {Array.from({ length: tiers }).map((_, level) => {
        const levelPallets = palletsByLevel.get(level);
        const levelBoxes = boxesByLevel.get(level) || [];
        const levelDirectItems = directItemsByLevel.get(level) || [];
        const slotCount = getShelfLevelSlotCount(shelf, level);
        const slotW = getShelfLevelPalletSlotWidth(shelf, level);
        const slotD = getShelfLevelPalletSlotDepth(shelf, level);

        // Палеты стоят на верхней грани балки текущего уровня
        const palletBottomY = getShelfLevelY(shelf, level) + SHELF_BEAM_H / 2 + 0.002;
        const boxesDirectlyOnBeam = levelBoxes.filter(b => !b.parentPalletId);
        const slotPrefix = `shelf-slot:${shelf.id}:${level}:`;
        const slotSuffix = showQrAddress && selectedObjectType === 'shelfSlot' && selectedItemId?.startsWith(slotPrefix)
          ? selectedItemId.slice(slotPrefix.length)
          : '';
        const qrSlot = /^\d+$/.test(slotSuffix) ? Number(slotSuffix) : -1;
        const hasQrSlot = qrSlot >= 0 && qrSlot < slotCount;
        const halfW = slotW * 0.46;
        const halfD = slotD * 0.42;
        const qrLevel = isQrLevel(level);
        const outlineHalfW = qrLevel ? shelf.width / 2 : halfW;
        const outlineHalfD = qrLevel ? shelfDepth / 2 : halfD;

        return (
          <group key={`level-${level}`}>
            {(hasQrSlot || qrLevel) && (
              <Line
                position={[qrLevel ? 0 : getShelfLevelPalletSlotX(shelf, level, qrSlot), palletBottomY + 0.025, qrLevel ? 0 : getShelfLevelPalletSlotZ(shelf, level, qrSlot)]}
                points={[[-outlineHalfW, 0, -outlineHalfD], [outlineHalfW, 0, -outlineHalfD], [outlineHalfW, 0, outlineHalfD], [-outlineHalfW, 0, outlineHalfD], [-outlineHalfW, 0, -outlineHalfD]]}
                color="#7dd3fc"
                lineWidth={4}
                depthTest={false}
                depthWrite={false}
                toneMapped={false}
                renderOrder={12}
                raycast={() => {}}
              />
            )}
            {Array.from({ length: slotCount }).map((_, slotIdx) => {
              const occupied = (levelPallets || []).some((p) => p.position === slotIdx) ||
                levelBoxes.some((b) => !b.parentPalletId && b.position === slotIdx) ||
                levelDirectItems.some((item) => (item.shelfSlot ?? 0) === slotIdx);
              if (occupied) return null;
              return (
                <mesh
                  key={`slot-${level}-${slotIdx}`}
                  position={[getShelfLevelPalletSlotX(shelf, level, slotIdx), palletBottomY + 0.012, getShelfLevelPalletSlotZ(shelf, level, slotIdx)]}
                  onClick={handleShelfClick(level, slotIdx)}
                >
                  <boxGeometry args={[slotW * 0.92, 0.012, slotD * 0.84]} />
                  <meshBasicMaterial
                    color={focusMode ? '#cbd5e1' : '#38bdf8'}
                    transparent
                    opacity={focusMode ? 0.035 : selectedTool === 'pallet' || selectedTool === 'box' || selectedTool === 'move' ? 0.22 : 0.08}
                  />
                </mesh>
              );
            })}

            {levelPallets && levelPallets.map((pallet, idx) => {
              const px = getShelfLevelPalletSlotX(shelf, level, pallet.position ?? idx);
              const pz = getShelfLevelPalletSlotZ(shelf, level, pallet.position ?? idx);
              const palletSize = getPalletRenderSize(pallet, shelf, slotW, slotD);
              const py = palletBottomY;
              const palletItems = items.filter((i) => i.palletId === pallet.id);
              const palletBoxes = levelBoxes.filter(b => b.parentPalletId === pallet.id);
              const sortedLayers = [...new Set(palletItems.map((i) => i.layer))].sort((a, b) => a - b);
              const layerBottomY = new Map<number, number>();
              let deckTop = palletSize.sizeH;
              for (const L of sortedLayers) {
                layerBottomY.set(L, deckTop);
                const heights = palletItems.filter((i) => i.layer === L).map((i) => i.sizeH);
                const maxH = heights.length > 0 ? Math.max(...heights) : MIN_ITEM_DIM_M;
                deckTop += maxH + 0.005;
              }

              return (
                <group key={pallet.id} position={[px, py, pz]} rotation={[0, pallet.rotation ?? 0, 0]}
                  userData={{ warehousePalletId: pallet.id }}>
                  <PalletModel
                    width={palletSize.sizeW}
                    depth={palletSize.sizeD}
                    height={palletSize.sizeH}
                    damaged={pallet.condition === 'damaged'}
                    selected={highlightedItemId === pallet.id && highlightedObjectType === 'pallet'}
                    focusMode={focusMode && highlightedItemId !== pallet.id}
                    shadowsEnabled
                    onClick={handlePalletClick(pallet.id)}
                  />

                  {layoutPalletBoxes(palletBoxes, palletSize.sizeW, palletSize.sizeD, palletSize.sizeH,
                    0, palletCargoHeight(shelf, level, palletSize.sizeH),
                  ).map(({ box, position, width: renderW, depth: renderD, height: renderH }) => {
                    const boxItems = items.filter((item) => item.boxId === box.id);

                    return (
                      <group
                        key={box.id}
                        position={position}
                        rotation={[0, box.rotation ?? 0, 0]}
                      >
                        <mesh
                          castShadow
                          receiveShadow
                          onClick={(event) => {
                            event.stopPropagation();
                            if (selectedTool === 'delete' && canEditWarehouse) removeBox(box.id);
                            else if (selectedTool === 'item' && canEditWarehouse) openAddItemDialog(box.id);
                            else if (selectedTool === 'select' || selectedTool === 'move' || selectedTool === 'rotate') handleShelfContentClick(box.id, event.nativeEvent, () => selectItem(box.id, 'box'));
                          }}
                        >
                          <boxGeometry args={[renderW, renderH, renderD]} />
                          <meshStandardMaterial
                            color={focusMode ? '#cbd5e1' : box.condition === 'damaged' ? '#991b1b' : box.color}
                            roughness={focusMode ? 0.92 : 0.8}
                            metalness={focusMode ? 0 : 0.08}
                          />
                        </mesh>
                        {boxItems.slice(0, 4).map((item, itemIndex) => {
                          const columns = Math.min(2, boxItems.length);
                          const x = (itemIndex % columns - (columns - 1) / 2) * Math.min(0.09, renderW * 0.22);
                          const z = (Math.floor(itemIndex / columns) - 0.5) * Math.min(0.09, renderD * 0.22);
                          const itemW = Math.max(MIN_ITEM_DIM_M, Math.min(item.sizeW, renderW * 0.32));
                          const itemD = Math.max(MIN_ITEM_DIM_M, Math.min(item.sizeD, renderD * 0.32));
                          const itemH = Math.max(MIN_ITEM_DIM_M, Math.min(item.sizeH, renderH * 0.32));
                          return (
                            <mesh
                              key={item.id}
                              position={[x, -renderH / 6, z]}
                              rotation={[0, item.rotation ?? 0, 0]}
                              castShadow
                              onClick={handleItemClick(item.id)}
                            >
                              <boxGeometry args={[itemW, itemH, itemD]} />
                              <meshStandardMaterial color={focusMode ? '#cbd5e1' : item.color} roughness={focusMode ? 0.82 : 0.3} metalness={focusMode ? 0 : 0.06} emissive={focusMode ? '#000000' : item.color} emissiveIntensity={focusMode ? 0 : 0.12} />
                            </mesh>
                          );
                        })}
                        {boxItems.length === 0 ? (
                          <mesh position={[0, renderH / 2 + 0.006, 0]}>
                            <boxGeometry args={[renderW * 1.01, 0.01, renderD * 1.01]} />
                            <meshStandardMaterial color={focusMode ? '#b8c3d1' : box.condition === 'damaged' ? '#7f1d1d' : box.color} roughness={focusMode ? 0.92 : 0.82} />
                          </mesh>
                        ) : (
                          <group position={[0, renderH / 2 + 0.006, 0]}>
                            <mesh position={[-renderW / 2, 0, 0]} rotation={[0, 0, 0.5]} castShadow>
                              <boxGeometry args={[renderW * 0.42, 0.012, renderD]} />
                              <meshStandardMaterial color={focusMode ? '#cbd5e1' : box.color} roughness={focusMode ? 0.92 : 0.86} />
                            </mesh>
                            <mesh position={[renderW / 2, 0, 0]} rotation={[0, 0, -0.5]} castShadow>
                              <boxGeometry args={[renderW * 0.42, 0.012, renderD]} />
                              <meshStandardMaterial color={focusMode ? '#cbd5e1' : box.color} roughness={focusMode ? 0.92 : 0.86} />
                            </mesh>
                          </group>
                        )}
                      </group>
                    );
                  })}

                  {sortedLayers.map((layerIdx) => {
                    const layerItems = palletItems
                      .filter((i) => i.layer === layerIdx)
                      .sort((a, b) => a.position - b.position);

                    const baseY = layerBottomY.get(layerIdx) ?? PALLET_H;

                    return layerItems.map((item, i) => {
                      const { x, z } = getItemGridPos(
                        i,
                        layerItems.length,
                        palletSize.sizeW,
                        palletSize.sizeD,
                      );
                      const yCenter = baseY + item.sizeH / 2;
                      const isItemSelected = focusedItemId === item.id;
                      const renderW = Math.max(MIN_ITEM_DIM_M, item.sizeW - ITEM_RENDER_GAP);
                      const renderH = Math.max(MIN_ITEM_DIM_M, item.sizeH - ITEM_RENDER_GAP);
                      const renderD = Math.max(MIN_ITEM_DIM_M, item.sizeD - ITEM_RENDER_GAP);
                      return (
                        <group key={item.id} position={[x, yCenter, z]} rotation={[0, item.rotation ?? 0, 0]}>
                          {isItemSelected && (
                            <mesh>
                              <boxGeometry args={[renderW + 0.05, renderH + 0.05, renderD + 0.05]} />
                              <meshBasicMaterial color="#f59e0b" transparent opacity={0.34} wireframe depthWrite={false} />
                            </mesh>
                          )}
                          <mesh onClick={handleItemClick(item.id)}>
                            <boxGeometry args={[renderW, renderH, renderD]} />
                            <meshStandardMaterial
                              color={isItemSelected ? '#f97316' : focusMode ? '#cbd5e1' : item.color}
                              roughness={isItemSelected ? 0.28 : focusMode ? 0.72 : 0.35}
                              metalness={isItemSelected ? 0.12 : 0.04}
                              emissive={isItemSelected ? '#f59e0b' : '#000000'}
                              emissiveIntensity={isItemSelected ? 0.75 : 0}
                            />
                          </mesh>
                        </group>
                      );
                    });
                  })}
                </group>
              );
            })}
            
            {boxesDirectlyOnBeam.map((box) => (
                <BoxMesh key={box.id} box={box} shelf={shelf} pallets={pallets} />
            ))}

            {Array.from({ length: slotCount }).map((_, slotIdx) => {
              const slotItems = levelDirectItems.filter((item) => (item.shelfSlot ?? 0) === slotIdx);
              if (slotItems.length === 0) return null;
              const sortedLayers = [...new Set(slotItems.map((item) => item.layer))].sort((a, b) => a - b);
              const layerBottomY = new Map<number, number>();
              let stackTop = 0;
              for (const layerIdx of sortedLayers) {
                layerBottomY.set(layerIdx, stackTop);
                const maxH = Math.max(...slotItems.filter((item) => item.layer === layerIdx).map((item) => item.sizeH), MIN_ITEM_DIM_M);
                stackTop += maxH + 0.005;
              }
              return (
                <group key={`direct-items-${level}-${slotIdx}`} position={[getShelfLevelPalletSlotX(shelf, level, slotIdx), palletBottomY, getShelfLevelPalletSlotZ(shelf, level, slotIdx)]}>
                  {sortedLayers.flatMap((layerIdx) => {
                    const layerItems = slotItems
                      .filter((item) => item.layer === layerIdx)
                      .sort((a, b) => a.position - b.position);
                    const baseY = layerBottomY.get(layerIdx) ?? 0;
                    return layerItems.map((item, itemIdx) => {
                      const { x, z } = getItemGridPos(itemIdx, layerItems.length, slotW * 0.92, slotD * 0.84);
                      const isItemSelected = focusedItemId === item.id;
                      const renderW = Math.max(MIN_ITEM_DIM_M, item.sizeW - ITEM_RENDER_GAP);
                      const renderH = Math.max(MIN_ITEM_DIM_M, item.sizeH - ITEM_RENDER_GAP);
                      const renderD = Math.max(MIN_ITEM_DIM_M, item.sizeD - ITEM_RENDER_GAP);
                      return (
                        <group key={item.id} position={[x, baseY + item.sizeH / 2, z]} rotation={[0, item.rotation ?? 0, 0]}>
                          {isItemSelected && (
                            <mesh>
                              <boxGeometry args={[renderW + 0.05, renderH + 0.05, renderD + 0.05]} />
                              <meshBasicMaterial color="#f59e0b" transparent opacity={0.34} wireframe depthWrite={false} />
                            </mesh>
                          )}
                          <mesh onClick={handleItemClick(item.id)} castShadow receiveShadow>
                            <boxGeometry args={[renderW, renderH, renderD]} />
                            <meshStandardMaterial
                              color={isItemSelected ? '#f97316' : focusMode ? '#cbd5e1' : item.color}
                              roughness={isItemSelected ? 0.28 : focusMode ? 0.72 : 0.35}
                              metalness={isItemSelected ? 0.12 : 0.04}
                              emissive={isItemSelected ? '#f59e0b' : '#000000'}
                              emissiveIntensity={isItemSelected ? 0.75 : 0}
                            />
                          </mesh>
                        </group>
                      );
                    });
                  })}
                </group>
              );
            })}
          </group>
        );
      })}

      {/* Выделение стеллажа оставляем через цвет стоек/балок, без прозрачной оболочки.
          Она давала артефакты рендера на товарах при движении камеры. */}
    </group>
  </>
  );
}, (before, after) => before.shelf === after.shelf
  && sameRecords(before.pallets, after.pallets)
  && sameRecords(before.boxes, after.boxes)
  && sameRecords(before.items, after.items));
