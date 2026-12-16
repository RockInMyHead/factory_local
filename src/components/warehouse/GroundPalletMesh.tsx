import { useRef, useState } from 'react';
import { Html } from '@react-three/drei';
import { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import {
  type Box,
  type Pallet,
  useWarehouseStore,
  PALLET_DEPTH_M,
  PALLET_H,
  PALLET_SLOT_X,
  normalizePalletName,
} from '@/store/warehouseStore';
import { canUser, useAuthStore, useCanEditWarehouse } from '@/store/authStore';
import { createAutoMoveTask } from '@/lib/taskApi';
import { putWarehouseState } from '@/hooks/useWarehouseSync';
import { toast } from 'sonner';
import { PalletModel } from './PalletModel';
import { layoutPalletBoxes } from './palletBoxLayout';
import { DragProjectionGuide } from './DragProjectionGuide';
import { useGroundObjectDrag } from './useGroundObjectDrag';

interface GroundPalletMeshProps {
  pallet: Pallet;
  boxes: Box[];
  shadowsEnabled?: boolean;
}

export const GroundPalletMesh = ({ pallet, boxes, shadowsEnabled = false }: GroundPalletMeshProps) => {
  const ref = useRef<THREE.Group>(null);
  const [hovered, setHovered] = useState(false);
  const selectedTool = useWarehouseStore((s) => s.selectedTool);
  const selectedItemId = useWarehouseStore((s) => s.selectedItemId);
  const selectedObjectType = useWarehouseStore((s) => s.selectedObjectType);
  const highlightedItemId = useWarehouseStore((s) => s.highlightedItemId);
  const highlightedObjectType = useWarehouseStore((s) => s.highlightedObjectType);
  const selectItem = useWarehouseStore((s) => s.selectItem);
  const removePallet = useWarehouseStore((s) => s.removePallet);
  const openAddItemDialog = useWarehouseStore((s) => s.openAddItemDialog);
  const addBoxToPallet = useWarehouseStore((s) => s.addBoxToPallet);
  const items = useWarehouseStore((s) => s.items);
  const canEditWarehouse = useCanEditWarehouse();
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const canCreateAutoTasks = Boolean(token && user && canUser(user, 'manage_employees'));

  const [x, z] = pallet.groundPosition ?? [0, 0];
  const w = pallet.sizeW ?? PALLET_SLOT_X;
  const d = pallet.sizeD ?? PALLET_DEPTH_M;
  const h = pallet.sizeH ?? PALLET_H;
  const drag = useGroundObjectDrag({ id: pallet.id, kind: 'pallet', position: [x, z], width: w, depth: d, rotation: pallet.rotation ?? 0, roomId: pallet.roomId, floorIndex: pallet.floorIndex, enabled: canEditWarehouse && selectedTool === 'move' });
  const palletItems = items.filter((item) => item.palletId === pallet.id);
  const palletBoxes = boxes.filter((box) => box.parentPalletId === pallet.id);
  const palletName = normalizePalletName(pallet.name, 0);
  const isSelected =
    (selectedObjectType === 'pallet' && selectedItemId === pallet.id) ||
    (highlightedObjectType === 'pallet' && highlightedItemId === pallet.id);
  const palletFocusMode = highlightedObjectType === 'pallet' && Boolean(highlightedItemId);
  const mutedByFocus = palletFocusMode && highlightedItemId !== pallet.id;

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (drag.suppressClickRef.current) return;
    if (selectedTool === 'move' && canEditWarehouse) {
      selectItem(pallet.id, 'pallet', false);
      return;
    }
    if (selectedTool === 'delete' && canEditWarehouse) {
      removePallet(pallet.id);
    } else if (selectedTool === 'box' && canEditWarehouse) {
      const boxName = `Коробка ${boxes.length + 1}`;
      const createdBoxId = addBoxToPallet(pallet.id);
      if (createdBoxId && canCreateAutoTasks && token) {
        void putWarehouseState(token)
          .then(() =>
            createAutoMoveTask(token, {
              objectType: 'box',
              objectId: createdBoxId,
              objectName: boxName,
              sourceQrId: boxName,
              target: {
                palletId: pallet.id,
                label: `Палета ${pallet.name}`,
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
    } else if (selectedTool === 'item' && canEditWarehouse) {
      openAddItemDialog(pallet.id);
    } else {
      selectItem(isSelected ? null : pallet.id, 'pallet');
    }
  };

  return (<>
    {drag.dragging && <DragProjectionGuide to={[x, z]} floorY={0} width={w} depth={d} rotation={pallet.rotation ?? 0} guides={drag.guides} />}
    <group
      ref={ref}
      position={[x, 0, z]}
      userData={{ warehousePalletId: pallet.id }}
      rotation={[0, pallet.rotation ?? 0, 0]}
      onClick={handleClick}
      onPointerDown={drag.onPointerDown}
      onPointerMove={drag.onPointerMove}
      onPointerUp={drag.onPointerUp}
      onPointerCancel={drag.onPointerUp}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHovered(true);
        if (selectedTool === 'move' && canEditWarehouse) document.body.style.cursor = 'grab';
      }}
      onPointerOut={() => { setHovered(false); if (!drag.dragging) document.body.style.cursor = ''; }}
    >
      <PalletModel width={w} depth={d} height={h} damaged={pallet.condition === 'damaged'} selected={isSelected} focusMode={mutedByFocus} shadowsEnabled={shadowsEnabled} />

      {layoutPalletBoxes(palletBoxes, w, d, h).map(({ box, position, width, height, depth }) => {
        const rotation = pallet.rotation ?? 0;
        const [boxX, , boxZ] = position;
        const center: [number, number] = [
          x + boxX * Math.cos(rotation) + boxZ * Math.sin(rotation),
          z - boxX * Math.sin(rotation) + boxZ * Math.cos(rotation),
        ];
        return (
          <DraggablePalletBox
            key={box.id}
            box={box}
            center={center}
            enabled={canEditWarehouse && selectedTool === 'move'}
            onClick={(event) => {
              if (selectedTool === 'delete') return;
              event.stopPropagation();
              if (selectedTool === 'item' && canEditWarehouse) openAddItemDialog(box.id);
              else selectItem(box.id, 'box', selectedTool !== 'move');
            }}
            castShadow={shadowsEnabled}
            receiveShadow={shadowsEnabled}
            position={position}
            rotation={[0, box.rotation ?? 0, 0]}
          >
            <boxGeometry args={[width, height, depth]} />
            <meshStandardMaterial color={palletFocusMode ? '#cbd5e1' : box.condition === 'damaged' ? '#991b1b' : box.color} roughness={palletFocusMode ? 0.92 : 0.8} metalness={palletFocusMode ? 0 : 0.08} />
          </DraggablePalletBox>
        );
      })}

      {shadowsEnabled && (
        <mesh position={[0, -0.006, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry key={`shadow-${w}-${d}`} args={[w * 1.18, d * 1.18]} />
          <meshBasicMaterial color="#0f172a" transparent opacity={0.08} depthWrite={false} />
        </mesh>
      )}

      <Html
        position={[0, h + 0.16, 0]}
        center
        distanceFactor={6}
        style={{ pointerEvents: 'none', display: hovered || isSelected ? 'block' : 'none' }}
      >
        <div className="whitespace-nowrap rounded border border-white/20 bg-black/80 px-2 py-1 text-[10px] text-white">
          {palletName} на полу ({palletItems.length} тов.)
        </div>
      </Html>

      {(isSelected || (hovered && selectedTool === 'delete')) && (
        <mesh position={[0, h / 2, 0]}>
          <boxGeometry key={`outline-${w}-${h}-${d}`} args={[w + 0.03, h + 0.03, d + 0.03]} />
          <meshBasicMaterial
            color={selectedTool === 'delete' ? '#ef4444' : '#3b82f6'}
            wireframe
            transparent
            opacity={0.55}
          />
        </mesh>
      )}
    </group>
  </>);
};

function DraggablePalletBox({ box, center, enabled, children, onClick, ...mesh }: import('@react-three/fiber').ThreeElements['mesh'] & {
  box: import('@/store/warehouseStore').Box;
  center: [number, number];
  enabled: boolean;
}) {
  const drag = useGroundObjectDrag({ id: box.id, kind: 'box', position: center,
    width: box.sizeW, depth: box.sizeD, rotation: box.rotation ?? 0, enabled, detachOnDrop: true });
  return <mesh {...mesh} onPointerDown={drag.onPointerDown} onPointerMove={drag.onPointerMove} onPointerUp={drag.onPointerUp}
    onClick={event => { if (!drag.suppressClickRef.current) onClick?.(event); }}>
    {children}
  </mesh>;
}
