import { useEffect, useRef, useState } from 'react';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { useWarehouseStore } from '@/store/warehouseStore';
import { snapWarehouseDrag, type DragAlignmentGuide } from './dragSnap';
import { groundSnapRadius } from './dragScreenSnap';
import { createDragProjection } from './dragProjection';
import { usePlacementAssist } from './placementAssist';
import { dropBoxOnPallet } from './dropBoxOnPallet';

type Point = [number, number];
type GroundKind = 'pallet' | 'box' | 'item';

interface GroundDragOptions {
  id: string;
  kind: GroundKind;
  position: Point;
  width: number;
  depth: number;
  rotation: number;
  roomId?: string;
  floorIndex?: number;
  enabled: boolean;
  detachOnDrop?: boolean;
}


export function useGroundObjectDrag(options: GroundDragOptions) {
  const { camera, gl, scene } = useThree();
  const [dragging, setDragging] = useState(false);
  const [guides, setGuides] = useState<DragAlignmentGuide[]>([]);
  const guidesRef = useRef<DragAlignmentGuide[]>([]);
  const pointRef = useRef(new THREE.Vector3());
  const dragRef = useRef<{
    pointerId: number;
    project: ReturnType<typeof createDragProjection>;
    target: { releasePointerCapture?: (id: number) => void; hasPointerCapture?: (id: number) => boolean };
    offset: Point;
    startClient: Point;
    moved: boolean;
    undoSaved: boolean;
    destination?: Point;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const cleanupRef = useRef<(() => void) | null>(null);
  const setGroundObjectPosition = useWarehouseStore((state) => state.setGroundObjectPosition);
  const setObjectRotationDragging = useWarehouseStore((state) => state.setObjectRotationDragging);

  const end = (pointerId: number) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== pointerId) return;
    cleanupRef.current?.();
    cleanupRef.current = null;
    if (!drag.target.hasPointerCapture || drag.target.hasPointerCapture(pointerId)) drag.target.releasePointerCapture?.(pointerId);
    dragRef.current = null;
    guidesRef.current = [];
    setGuides([]);
    setDragging(false);
    setObjectRotationDragging(false);
    document.body.style.cursor = '';
    if (drag.moved) window.setTimeout(() => { suppressClickRef.current = false; }, 0);
  };

  useEffect(() => () => {
    cleanupRef.current?.();
    if (dragRef.current) setObjectRotationDragging(false);
    dragRef.current = null;
    document.body.style.cursor = '';
  }, [setObjectRotationDragging]);

  const onPointerDown = (event: ThreeEvent<PointerEvent>) => {
    if (!options.enabled || event.button !== 0) return;
    const project = createDragProjection(camera, gl.domElement, event.point.y);
    const grabbed = project(event.nativeEvent.clientX, event.nativeEvent.clientY);
    if (!grabbed) return;
    pointRef.current.copy(grabbed);
    event.nativeEvent.preventDefault();
    event.stopPropagation();
    event.nativeEvent.stopImmediatePropagation();
    useWarehouseStore.getState().selectItem(options.id, options.kind, false);
    const point = pointRef.current;
    dragRef.current = {
      pointerId: event.pointerId,
      project,
      target: event.target as { releasePointerCapture?: (id: number) => void; hasPointerCapture?: (id: number) => boolean },
      offset: [options.position[0] - point.x, options.position[1] - point.z],
      startClient: [event.nativeEvent.clientX, event.nativeEvent.clientY],
      moved: false,
      undoSaved: false,
    };
    const onEnd = (nativeEvent: PointerEvent) => {
      const drag = dragRef.current;
      if (drag?.pointerId !== nativeEvent.pointerId) return;
      end(nativeEvent.pointerId);
      if (nativeEvent.type === 'pointerup' && drag.moved && options.kind === 'box') {
        const placed = dropBoxOnPallet(camera, scene, gl.domElement, options.id, nativeEvent, !drag.undoSaved);
        if (!placed && options.detachOnDrop && drag.destination) {
          useWarehouseStore.getState().moveSelectedObjectToPosition(drag.destination, true);
        }
      }
    };
    const onBlur = () => { if (dragRef.current) end(dragRef.current.pointerId); };
    window.addEventListener('pointerup', onEnd, true);
    window.addEventListener('pointercancel', onEnd, true);
    window.addEventListener('blur', onBlur);
    cleanupRef.current = () => {
      window.removeEventListener('pointerup', onEnd, true);
      window.removeEventListener('pointercancel', onEnd, true);
      window.removeEventListener('blur', onBlur);
    };
    setDragging(true);
    setObjectRotationDragging(true);
    document.body.style.cursor = 'grabbing';
    (event.target as { setPointerCapture?: (id: number) => void }).setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event: ThreeEvent<PointerEvent>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const point = drag.project(event.nativeEvent.clientX, event.nativeEvent.clientY);
    if (!point) return;
    pointRef.current.copy(point);
    event.nativeEvent.preventDefault();
    event.stopPropagation();
    event.nativeEvent.stopImmediatePropagation();
    if (!drag.moved && Math.hypot(event.nativeEvent.clientX - drag.startClient[0], event.nativeEvent.clientY - drag.startClient[1]) >= 5) {
      drag.moved = true;
      suppressClickRef.current = true;
    }
    if (!drag.moved) return;
    if (options.detachOnDrop) {
      drag.destination = [point.x + drag.offset[0], point.z + drag.offset[1]];
      return;
    }
    const state = useWarehouseStore.getState();
    const current = options.kind === 'pallet' ? state.pallets.find((row) => row.id === options.id)?.groundPosition
      : options.kind === 'box' ? state.boxes.find((row) => row.id === options.id)?.groundPosition
        : state.items.find((row) => row.id === options.id)?.groundPosition;
    if (!current) return;
    const snap = snapWarehouseDrag({
      movingId: options.id,
      raw: [pointRef.current.x + drag.offset[0], pointRef.current.z + drag.offset[1]],
      width: options.width,
      depth: options.depth,
      rotation: options.rotation,
      roomId: options.roomId ?? state.activeRoomId,
      floorIndex: options.floorIndex ?? state.activeFloorIndex,
      shelves: state.shelves,
      sceneObjects: state.sceneObjects,
      pallets: state.pallets,
      boxes: state.boxes,
      items: state.items,
      disableSnap: event.nativeEvent.altKey || !usePlacementAssist.getState().enabled,
      movementStep: 0.001,
      snapRadius: groundSnapRadius(camera, gl.domElement, [pointRef.current.x + drag.offset[0], pointRef.current.z + drag.offset[1]]),
      previousGuides: guidesRef.current,
      from: current,
      blockWalls: true,
      allowWallTransfer: true,
    });
    guidesRef.current = snap.guides;
    setGuides(snap.guides);
    if (setGroundObjectPosition(options.kind, options.id, snap.position, !drag.undoSaved)) drag.undoSaved = true;
  };

  const onPointerUp = (event: ThreeEvent<PointerEvent>) => {
    if (!dragRef.current) return;
    event.nativeEvent.preventDefault();
    event.stopPropagation();
    end(event.pointerId);
  };

  return { dragging, guides, suppressClickRef, onPointerDown, onPointerMove, onPointerUp };
}
