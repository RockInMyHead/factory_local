import { useRef, useState } from 'react';
import { Html } from '@react-three/drei';
import { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { type WarehouseItem, useWarehouseStore, MIN_ITEM_DIM_M } from '@/store/warehouseStore';
import { useCanEditWarehouse } from '@/store/authStore';
import { DragProjectionGuide } from './DragProjectionGuide';
import { useGroundObjectDrag } from './useGroundObjectDrag';

interface GroundItemMeshProps {
  item: WarehouseItem;
}

export const GroundItemMesh = ({ item }: GroundItemMeshProps) => {
  const ref = useRef<THREE.Group>(null);
  const [hovered, setHovered] = useState(false);
  const selectedTool = useWarehouseStore((s) => s.selectedTool);
  const selectedItemId = useWarehouseStore((s) => s.selectedItemId);
  const selectedObjectType = useWarehouseStore((s) => s.selectedObjectType);
  const highlightedItemId = useWarehouseStore((s) => s.highlightedItemId);
  const highlightedObjectType = useWarehouseStore((s) => s.highlightedObjectType);
  const selectItem = useWarehouseStore((s) => s.selectItem);
  const removeItem = useWarehouseStore((s) => s.removeItem);
  const canEditWarehouse = useCanEditWarehouse();
  const [x, z] = item.groundPosition ?? [0, 0];
  const isFocused =
    (selectedObjectType === 'item' && selectedItemId === item.id) ||
    (highlightedObjectType === 'item' && highlightedItemId === item.id);
  const mutedByPalletFocus = highlightedObjectType === 'pallet' && Boolean(highlightedItemId);
  const w = Math.max(MIN_ITEM_DIM_M, item.sizeW);
  const d = Math.max(MIN_ITEM_DIM_M, item.sizeD);
  const drag = useGroundObjectDrag({ id: item.id, kind: 'item', position: [x, z], width: w, depth: d, rotation: item.rotation ?? 0, roomId: item.roomId, floorIndex: item.floorIndex, enabled: canEditWarehouse && selectedTool === 'move' });
  const h = Math.max(MIN_ITEM_DIM_M, item.sizeH);
  const isCoil = item.kind === 'coil';
  const stackY = isCoil ? item.layer * h * 0.82 : 0;
  const coilRadius = Math.max(MIN_ITEM_DIM_M, Math.min(w, h) / 2);
  const coilLength = Math.max(0.2, d);
  const coilInnerRadius = Math.max(coilRadius * 0.42, coilRadius - 0.22);
  const coilRingMajorRadius = (coilRadius + coilInnerRadius) / 2;
  const coilRingTubeRadius = Math.max(0.035, (coilRadius - coilInnerRadius) / 2);
  const ridgeCount = 36;

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (drag.suppressClickRef.current) return;
    if (selectedTool === 'move' && canEditWarehouse) {
      selectItem(item.id, 'item', false);
      return;
    }
    if (selectedTool === 'delete' && canEditWarehouse) {
      removeItem(item.id);
      return;
    }
    selectItem(isFocused ? null : item.id, 'item');
  };

  return (<>
    {drag.dragging && <DragProjectionGuide to={[x, z]} floorY={0} width={w} depth={d} rotation={item.rotation ?? 0} guides={drag.guides} />}
    <group
      ref={ref}
      position={[x, 0.025, z]}
      rotation={[0, item.rotation ?? 0, 0]}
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
      {isCoil ? (
        <group position={[0, stackY + coilRadius, 0]}>
          <mesh castShadow receiveShadow rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[coilRadius, coilRadius, coilLength, 96, 1, true]} />
            <meshStandardMaterial
              color={isFocused ? '#f97316' : mutedByPalletFocus ? '#cbd5e1' : '#8f989f'}
              roughness={isFocused ? 0.24 : 0.34}
              metalness={0.82}
              emissive={isFocused ? '#f59e0b' : '#000000'}
              emissiveIntensity={isFocused ? 0.55 : 0}
            />
          </mesh>

          <mesh castShadow receiveShadow rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[coilInnerRadius, coilInnerRadius, coilLength + 0.012, 72, 1, true]} />
            <meshStandardMaterial color="#27313a" roughness={0.6} metalness={0.35} side={THREE.BackSide} />
          </mesh>

          {[-1, 1].map((side) => (
            <group key={side} position={[0, 0, side * (coilLength / 2 + 0.008)]}>
              <mesh castShadow receiveShadow>
                <torusGeometry args={[coilRingMajorRadius, coilRingTubeRadius, 18, 96]} />
                <meshStandardMaterial color="#c1c7ca" roughness={0.38} metalness={0.82} />
              </mesh>
              <mesh position={[0, 0, side * 0.008]}>
                <torusGeometry args={[coilRingMajorRadius, Math.max(0.018, coilRingTubeRadius * 0.58), 12, 96]} />
                <meshStandardMaterial color="#1686cf" roughness={0.52} metalness={0.18} />
              </mesh>
              {Array.from({ length: ridgeCount }).map((_, idx) => {
                const angle = (idx / ridgeCount) * Math.PI * 2;
                const midR = (coilRadius + coilInnerRadius) / 2;
                return (
                  <mesh
                    key={idx}
                    position={[Math.cos(angle) * midR, Math.sin(angle) * midR, side * 0.02]}
                    rotation={[0, 0, angle - Math.PI / 2]}
                  >
                    <boxGeometry args={[0.012, Math.max(0.04, coilRadius - coilInnerRadius), 0.018]} />
                    <meshStandardMaterial color="#d8dde0" roughness={0.44} metalness={0.8} />
                  </mesh>
                );
              })}
            </group>
          ))}

          {[-0.28, 0, 0.28].map((offset) => (
            <mesh key={offset} position={[0, 0, offset * coilLength]}>
              <torusGeometry args={[coilRadius + 0.006, 0.008, 8, 96]} />
              <meshStandardMaterial color="#e5e7eb" roughness={0.32} metalness={0.75} />
            </mesh>
          ))}

          {[-0.32, 0.32].map((xOffset) => (
            <mesh key={xOffset} position={[xOffset * coilRadius, coilRadius + 0.012, 0]}>
              <boxGeometry args={[0.035, 0.018, coilLength * 1.08]} />
              <meshStandardMaterial color="#e5e7eb" roughness={0.36} metalness={0.72} />
            </mesh>
          ))}
        </group>
      ) : (
        <mesh castShadow receiveShadow position={[0, h / 2, 0]}>
          <boxGeometry args={[w, h, d]} />
          <meshStandardMaterial
            color={isFocused ? '#f97316' : mutedByPalletFocus ? '#cbd5e1' : item.color}
            roughness={isFocused ? 0.3 : mutedByPalletFocus ? 0.82 : 0.48}
            metalness={0.04}
            emissive={isFocused ? '#f59e0b' : '#000000'}
            emissiveIntensity={isFocused ? 0.65 : 0}
          />
        </mesh>
      )}
      <mesh position={[0, -0.006, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[w * 1.2, d * 1.2]} />
        <meshBasicMaterial color="#0f172a" transparent opacity={0.08} depthWrite={false} />
      </mesh>
      <Html
        position={[0, stackY + h + 0.16, 0]}
        center
        distanceFactor={6}
        style={{ pointerEvents: 'none', display: hovered || isFocused ? 'block' : 'none' }}
      >
        <div className="whitespace-nowrap rounded border border-white/20 bg-black/80 px-2 py-1 text-[10px] text-white">
          {item.name || (isCoil ? 'Бублик' : 'Товар')}
        </div>
      </Html>
      {isFocused && (
        isCoil ? (
          <mesh position={[0, stackY + coilRadius, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[coilRadius + 0.035, coilRadius + 0.035, coilLength + 0.04, 48, 1, true]} />
            <meshBasicMaterial color="#f59e0b" wireframe transparent opacity={0.78} depthWrite={false} />
          </mesh>
        ) : (
          <mesh position={[0, h / 2, 0]}>
            <boxGeometry args={[w + 0.05, h + 0.05, d + 0.05]} />
            <meshBasicMaterial color="#f59e0b" wireframe transparent opacity={0.62} depthWrite={false} />
          </mesh>
        )
      )}
    </group>
  </>);
};
