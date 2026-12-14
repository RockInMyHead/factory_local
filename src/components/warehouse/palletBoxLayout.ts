import { getItemGridPos, MAX_ITEMS_PER_LAYER, MIN_ITEM_DIM_M, type Box } from '@/store/warehouseStore';

const LAYER_GAP = 0.016;

export function layoutPalletBoxes(
  boxes: Box[],
  width: number,
  depth: number,
  deckHeight: number,
  offsetZ = 0,
  clearance = Infinity,
) {
  const ordered = [...boxes].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const layers: Box[][] = [];
  for (let index = 0; index < ordered.length; index += MAX_ITEMS_PER_LAYER) {
    layers.push(ordered.slice(index, index + MAX_ITEMS_PER_LAYER));
  }
  const layerHeights = layers.map(layer => Math.max(...layer.map(box => box.sizeH)));
  const totalHeight = layerHeights.reduce((total, height) => total + height + LAYER_GAP, 0);
  const heightScale = totalHeight > clearance ? Math.max(0, clearance) / totalHeight : 1;
  const cellsPerLayer = Math.min(ordered.length, MAX_ITEMS_PER_LAYER);
  let base = deckHeight;

  return layers.flatMap((layer, layerIndex) => {
    const bottom = base + LAYER_GAP * heightScale;
    base = bottom + layerHeights[layerIndex] * heightScale;
    return layer.map((box, position) => {
      const cell = getItemGridPos(position, cellsPerLayer, width, depth);
      const angle = box.rotation ?? 0;
      const sin = Math.abs(Math.sin(angle));
      const cos = Math.abs(Math.cos(angle));
      const boxWidth = Math.max(MIN_ITEM_DIM_M, box.sizeW);
      const boxDepth = Math.max(MIN_ITEM_DIM_M, box.sizeD);
      const scale = Math.min(1,
        Math.max(MIN_ITEM_DIM_M, cell.w * 0.84) / (boxWidth * cos + boxDepth * sin),
        Math.max(MIN_ITEM_DIM_M, cell.d * 0.84) / (boxWidth * sin + boxDepth * cos),
      );
      const height = box.sizeH * heightScale;
      return {
        box,
        position: [cell.x, bottom + height / 2, cell.z + offsetZ] as [number, number, number],
        width: Math.max(MIN_ITEM_DIM_M, boxWidth * scale),
        depth: Math.max(MIN_ITEM_DIM_M, boxDepth * scale),
        height,
      };
    });
  });
}
