import { useRef, useState } from 'react';
import { useFrame, ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import {
  useWarehouseStore,
  type Box,
  type Shelf,
  type Pallet,
  getShelfLevelPalletSlotWidth,
  getShelfLevelPalletSlotDepth,
  getShelfLevelPalletSlotX,
  getShelfLevelPalletSlotZ,
  getPalletRenderSize,
  getShelfLevelY,
  PALLET_DEPTH_M,
} from '@/store/warehouseStore';
import { useCanEditWarehouse } from '@/store/authStore';
import { handleShelfContentClick } from './shelfContentClick';

interface BoxMeshProps {
  box: Box;
  shelf: Shelf;
  pallets: Pallet[];
}

export const BoxMesh = ({ box, shelf, pallets }: BoxMeshProps) => {
  const meshRef = useRef<THREE.Group>(null);
  const [hovered, setHovered] = useState(false);
  const selectedTool = useWarehouseStore((s) => s.selectedTool);
  const selectedItemId = useWarehouseStore((s) => s.selectedItemId);
  const selectedObjectType = useWarehouseStore((s) => s.selectedObjectType);
  const highlightedItemId = useWarehouseStore((s) => s.highlightedItemId);
  const highlightedObjectType = useWarehouseStore((s) => s.highlightedObjectType);
  const selectItem = useWarehouseStore((s) => s.selectItem);
  const removeBox = useWarehouseStore((s) => s.removeBox);
  const openAddItemDialog = useWarehouseStore((s) => s.openAddItemDialog);
  const items = useWarehouseStore((s) => s.items);
  const canEditWarehouse = useCanEditWarehouse();

  const isSelected =
    (selectedObjectType === 'box' && selectedItemId === box.id) ||
    (highlightedObjectType === 'box' && highlightedItemId === box.id);
  const mutedByPalletFocus = highlightedObjectType === 'pallet' && Boolean(highlightedItemId);

  const parentPallet = box.parentPalletId ? pallets.find(p => p.id === box.parentPalletId) : null;
  const level = parentPallet?.shelfLevel ?? box.shelfLevel;
  const slot = parentPallet?.position ?? box.position;
  const slotW = getShelfLevelPalletSlotWidth(shelf, level);
  const slotDepth = Math.min(PALLET_DEPTH_M, getShelfLevelPalletSlotDepth(shelf, level) * 0.94);
  const px = getShelfLevelPalletSlotX(shelf, level, slot);
  const py = getShelfLevelY(shelf, level) + 0.05
    + (parentPallet ? getPalletRenderSize(parentPallet, shelf, slotW).sizeH : 0);
  const pz = getShelfLevelPalletSlotZ(shelf, level, slot);

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (selectedTool === 'delete' && canEditWarehouse) {
      removeBox(box.id);
    } else if (selectedTool === 'item' && canEditWarehouse) {
      openAddItemDialog(box.id);
    } else if (selectedTool === 'select') {
      selectItem(box.id, 'box', true);
    } else if (selectedTool === 'move' || selectedTool === 'rotate') {
      handleShelfContentClick(box.id, e.nativeEvent, () => selectItem(box.id, 'box', true));
    }
  };

  const boxItems = items.filter(it => it.boxId === box.id);
  const focusedItemId =
    selectedObjectType === 'item'
      ? selectedItemId
      : highlightedObjectType === 'item'
        ? highlightedItemId
        : null;

  return (
    <group
      ref={meshRef}
      position={[px, py, pz]}
      rotation={[0, box.rotation ?? 0, 0]}
      onClick={handleClick}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHovered(true);
      }}
      onPointerOut={() => setHovered(false)}
    >
      <mesh castShadow receiveShadow position={[0, box.sizeH / 2, 0]}>
        <boxGeometry args={[box.sizeW, box.sizeH, box.sizeD]} />
        <meshStandardMaterial
          color={mutedByPalletFocus ? '#cbd5e1' : box.condition === 'damaged' ? '#991b1b' : box.color}
          roughness={0.8}
          metalness={0.1}
          emissive={isSelected ? box.color : '#000'}
          emissiveIntensity={isSelected ? 0.3 : 0}
        />
      </mesh>

      {box.condition === 'damaged' && (
        <group position={[0, box.sizeH * 0.54, 0]}>
          <mesh rotation={[0, 0, 0.72]} position={[0, 0, -box.sizeD * 0.51]}>
            <boxGeometry args={[box.sizeW * 0.9, 0.014, 0.03]} />
            <meshStandardMaterial color="#fecaca" roughness={0.75} />
          </mesh>
          <mesh rotation={[0, 0, -0.5]} position={[0, 0, box.sizeD * 0.51]}>
            <boxGeometry args={[box.sizeW * 0.7, 0.014, 0.03]} />
            <meshStandardMaterial color="#fecaca" roughness={0.75} />
          </mesh>
        </group>
      )}

      {/* Decorative flaps - closed if empty, slightly open or removed if filled */}
      {boxItems.length === 0 ? (
        <mesh position={[0, box.sizeH, 0]} rotation={[0, 0, 0]}>
           <boxGeometry args={[box.sizeW * 1.01, 0.01, box.sizeD * 1.01]} />
           <meshStandardMaterial color={mutedByPalletFocus ? '#b8c3d1' : new THREE.Color(box.color).multiplyScalar(0.9)} />
        </mesh>
      ) : (
        <>
          {/* Open flaps */}
          <group position={[0, box.sizeH, 0]}>
            <mesh position={[-box.sizeW/2, 0, 0]} rotation={[0, 0, 0.5]}>
              <boxGeometry args={[box.sizeW * 0.4, 0.01, box.sizeD]} />
              <meshStandardMaterial color={mutedByPalletFocus ? '#b8c3d1' : new THREE.Color(box.color).multiplyScalar(0.9)} />
            </mesh>
            <mesh position={[box.sizeW/2, 0, 0]} rotation={[0, 0, -0.5]}>
              <boxGeometry args={[box.sizeW * 0.4, 0.01, box.sizeD]} />
              <meshStandardMaterial color={mutedByPalletFocus ? '#b8c3d1' : new THREE.Color(box.color).multiplyScalar(0.9)} />
            </mesh>
          </group>
        </>
      )}

      {/* Box Label */}
      <Html
        position={[0, box.sizeH + 0.1, 0]}
        center
        distanceFactor={6}
        style={{
          pointerEvents: 'none',
          display: hovered || isSelected ? 'block' : 'none',
        }}
      >
        <div className="px-2 py-1 bg-black/80 text-white text-[10px] rounded border border-white/20 whitespace-nowrap">
          {box.name} ({boxItems.length} тов.)
        </div>
      </Html>

      {/* Items inside box - simple visualization */}
      {boxItems.length > 0 && (
        <group position={[0, 0.01, 0]}>
          {boxItems.slice(0, 4).map((item, idx) => {
            const row = Math.floor(idx / 2);
            const col = idx % 2;
            const itemW = Math.min(box.sizeW, slotW) * 0.4;
            const itemD = Math.min(box.sizeD, slotDepth) * 0.4;
            const itemH = box.sizeH * 0.55;
            const visualW = Math.min(item.sizeW || itemW, itemW);
            const visualD = Math.min(item.sizeD || itemD, itemD);
            const visualH = Math.min(item.sizeH || itemH, itemH);
            const dx = (col - 0.5) * itemW;
            const dz = (row - 0.5) * itemD;
            const isItemSelected = focusedItemId === item.id;
            return (
              <group key={item.id} position={[dx, box.sizeH / 3, dz]} rotation={[0, item.rotation ?? 0, 0]}>
                {isItemSelected && (
                  <mesh>
                    <boxGeometry args={[
                      visualW + 0.01,
                      visualH + 0.01,
                      visualD + 0.01,
                    ]} />
                    <meshBasicMaterial color="#f59e0b" transparent opacity={0.34} wireframe depthWrite={false} />
                  </mesh>
                )}
                <mesh onClick={(e) => { e.stopPropagation(); if (selectedTool === 'select' || selectedTool === 'move' || selectedTool === 'rotate') handleShelfContentClick(item.id, e.nativeEvent, () => selectItem(item.id, 'item')); }}>
                  <boxGeometry args={[visualW, visualH, visualD]} />
                  <meshStandardMaterial
                    color={isItemSelected ? '#f97316' : mutedByPalletFocus ? '#cbd5e1' : item.color || '#fff'}
                    emissive={isItemSelected ? '#f59e0b' : '#000000'}
                    emissiveIntensity={isItemSelected ? 0.75 : 0}
                  />
                </mesh>
              </group>
            );
          })}
        </group>
      )}

      {/* Selection highlight */}
      {(isSelected || (hovered && selectedTool === 'delete')) && (
        <mesh position={[0, box.sizeH / 2, 0]}>
          <boxGeometry args={[box.sizeW + 0.02, box.sizeH + 0.02, box.sizeD + 0.02]} />
          <meshBasicMaterial
            color={selectedTool === 'delete' ? '#ef4444' : '#3b82f6'}
            wireframe
            transparent
            opacity={0.5}
          />
        </mesh>
      )}
    </group>
  );
};
