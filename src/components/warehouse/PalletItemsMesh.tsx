import type { ThreeEvent } from '@react-three/fiber';
import { getItemGridPos, MIN_ITEM_DIM_M, type WarehouseItem } from '@/store/warehouseStore';

const RENDER_GAP = 0.002;
const ignoreRaycast = () => {};

export function getPalletCargoAreas(depth: number, hasItems: boolean, hasBoxes: boolean) {
  const mixed = hasItems && hasBoxes;
  const areaDepth = mixed ? depth / 2 : depth;
  return {
    itemDepth: areaDepth,
    boxDepth: areaDepth,
    itemOffsetZ: mixed ? depth / 4 : 0,
    boxOffsetZ: mixed ? -depth / 4 : 0,
  };
}

export function layoutPalletItems(
  items: WarehouseItem[],
  width: number,
  depth: number,
  height: number,
  hasBoxes: boolean,
) {
  const { itemDepth, itemOffsetZ } = getPalletCargoAreas(depth, items.length > 0, hasBoxes);
  const layers = new Map<number, WarehouseItem[]>();
  for (const item of items) {
    const layer = layers.get(item.layer) ?? [];
    layer.push(item);
    layers.set(item.layer, layer);
  }
  let deck = height;
  return [...layers].sort(([left], [right]) => left - right).flatMap(([, layer]) => {
    const layerBase = deck;
    const ordered = layer.sort((left, right) => left.position - right.position);
    deck += Math.max(...ordered.map((item) => item.sizeH)) + 0.005;
    return ordered.map((item, index) => {
      const cell = getItemGridPos(index, ordered.length, width, itemDepth);
      const angle = item.rotation ?? 0;
      const cos = Math.abs(Math.cos(angle));
      const sin = Math.abs(Math.sin(angle));
      const renderWidth = Math.max(MIN_ITEM_DIM_M, item.sizeW - RENDER_GAP);
      const renderDepth = Math.max(MIN_ITEM_DIM_M, item.sizeD - RENDER_GAP);
      const scale = hasBoxes ? Math.min(1,
        Math.max(MIN_ITEM_DIM_M, cell.w) / (renderWidth * cos + renderDepth * sin),
        Math.max(MIN_ITEM_DIM_M, cell.d) / (renderWidth * sin + renderDepth * cos),
      ) : 1;
      return {
        item,
        position: [cell.x, layerBase + item.sizeH / 2, cell.z + itemOffsetZ] as [number, number, number],
        width: Math.max(MIN_ITEM_DIM_M, renderWidth * scale),
        height: Math.max(MIN_ITEM_DIM_M, item.sizeH - RENDER_GAP),
        depth: Math.max(MIN_ITEM_DIM_M, renderDepth * scale),
      };
    });
  });
}

type Props = {
  items: WarehouseItem[];
  width: number;
  depth: number;
  height: number;
  hasBoxes: boolean;
  selectedId?: string | null;
  muted?: boolean;
  shadowsEnabled?: boolean;
  onItemClick: (id: string, event: ThreeEvent<MouseEvent>) => void;
};

export function PalletItemsMesh({ items, width, depth, height, hasBoxes, selectedId, muted, shadowsEnabled, onItemClick }: Props) {
  return (
    <>
      {layoutPalletItems(items, width, depth, height, hasBoxes).map((cargo) => {
        const { item, position, width: w, height: h, depth: d } = cargo;
        const selected = item.id === selectedId;
        return (
          <group key={item.id} position={position} rotation={[0, item.rotation ?? 0, 0]}>
            {selected && <mesh raycast={ignoreRaycast}>
              <boxGeometry args={[w + 0.035, h + 0.035, d + 0.035]} />
              <meshBasicMaterial color="#f59e0b" wireframe transparent opacity={0.42} depthWrite={false} />
            </mesh>}
            <mesh onClick={(event) => onItemClick(item.id, event)} castShadow={shadowsEnabled} receiveShadow={shadowsEnabled}>
              <boxGeometry args={[w, h, d]} />
              <meshStandardMaterial color={selected ? '#f97316' : muted ? '#cbd5e1' : item.color || '#397fc8'}
                roughness={0.72} metalness={0.04} />
            </mesh>
            {w >= 0.035 && d >= 0.035 && <mesh raycast={ignoreRaycast}
              position={[w * 0.13, h / 2 + 0.001, d * 0.12]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[w * 0.39, d * 0.29]} />
              <meshBasicMaterial color={muted ? '#e2e8f0' : '#eef6ff'} />
            </mesh>}
          </group>
        );
      })}
    </>
  );
}
