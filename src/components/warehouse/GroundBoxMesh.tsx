import { useRef, useState } from 'react';
import { Html } from '@react-three/drei';
import { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { type Box, useWarehouseStore } from '@/store/warehouseStore';
import { useCanEditWarehouse } from '@/store/authStore';
import { DragProjectionGuide } from './DragProjectionGuide';
import { useGroundObjectDrag } from './useGroundObjectDrag';

interface GroundBoxMeshProps {
  box: Box;
}

export const GroundBoxMesh = ({ box }: GroundBoxMeshProps) => {
  const ref = useRef<THREE.Group>(null);
  const [hovered, setHovered] = useState(false);
  const selectedTool = useWarehouseStore((s) => s.selectedTool);
  const selectedItemId = useWarehouseStore((s) => s.selectedItemId);
  const selectedObjectType = useWarehouseStore((s) => s.selectedObjectType);
  const highlightedItemId = useWarehouseStore((s) => s.highlightedItemId);
  const highlightedObjectType = useWarehouseStore((s) => s.highlightedObjectType);
  const selectItem = useWarehouseStore((s) => s.selectItem);
  const openAddItemDialog = useWarehouseStore((s) => s.openAddItemDialog);
  const removeBox = useWarehouseStore((s) => s.removeBox);
  const items = useWarehouseStore((s) => s.items);
  const canEditWarehouse = useCanEditWarehouse();
  const isSelected =
    (selectedObjectType === 'box' && selectedItemId === box.id) ||
    (highlightedObjectType === 'box' && highlightedItemId === box.id);
  const mutedByPalletFocus = highlightedObjectType === 'pallet' && Boolean(highlightedItemId);
  const [x, z] = box.groundPosition ?? [0, 0];
  const drag = useGroundObjectDrag({ id: box.id, kind: 'box', position: [x, z], width: box.sizeW, depth: box.sizeD, rotation: box.rotation ?? 0, roomId: box.roomId, floorIndex: box.floorIndex, enabled: canEditWarehouse && selectedTool === 'move' });
  const boxItems = items.filter((item) => item.boxId === box.id);

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (drag.suppressClickRef.current) return;
    if (selectedTool === 'move' && canEditWarehouse) {
      selectItem(box.id, 'box', false);
      return;
    }
    if (selectedTool === 'delete' && canEditWarehouse) {
      removeBox(box.id);
    } else if (selectedTool === 'item' && canEditWarehouse) {
      openAddItemDialog(box.id);
    } else if (selectedTool === 'rotate' && canEditWarehouse) {
      selectItem(box.id, 'box');
    } else {
      selectItem(isSelected ? null : box.id, 'box');
    }
  };

  return (<>
    {drag.dragging && <DragProjectionGuide to={[x, z]} floorY={0} width={box.sizeW} depth={box.sizeD} rotation={box.rotation ?? 0} guides={drag.guides} />}
    <group
      ref={ref}
      position={[x, 0.025, z]}
      rotation={[0, box.rotation ?? 0, 0]}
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
      <mesh castShadow receiveShadow position={[0, box.sizeH / 2, 0]}>
        <boxGeometry args={[box.sizeW, box.sizeH, box.sizeD]} />
        <meshStandardMaterial
          color={mutedByPalletFocus ? '#cbd5e1' : box.condition === 'damaged' ? '#991b1b' : box.color}
          roughness={0.78}
          metalness={0.08}
          emissive={isSelected ? box.color : '#000000'}
          emissiveIntensity={isSelected ? 0.35 : 0}
        />
      </mesh>

      <mesh position={[0, box.sizeH + 0.01, 0]}>
        <boxGeometry args={[box.sizeW * 1.01, 0.012, box.sizeD * 1.01]} />
        <meshStandardMaterial color={mutedByPalletFocus ? '#b8c3d1' : new THREE.Color(box.color).multiplyScalar(0.9)} roughness={0.82} />
      </mesh>

      <mesh position={[0, -0.006, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[box.sizeW * 1.18, box.sizeD * 1.18]} />
        <meshBasicMaterial color="#0f172a" transparent opacity={0.08} depthWrite={false} />
      </mesh>

      <Html
        position={[0, box.sizeH + 0.16, 0]}
        center
        distanceFactor={6}
        style={{ pointerEvents: 'none', display: hovered || isSelected ? 'block' : 'none' }}
      >
        <div className="whitespace-nowrap rounded border border-white/20 bg-black/80 px-2 py-1 text-[10px] text-white">
          {box.name} на полу ({boxItems.length} тов.)
        </div>
      </Html>

      {(isSelected || (hovered && selectedTool === 'delete')) && (
        <mesh position={[0, box.sizeH / 2, 0]}>
          <boxGeometry args={[box.sizeW + 0.03, box.sizeH + 0.03, box.sizeD + 0.03]} />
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
