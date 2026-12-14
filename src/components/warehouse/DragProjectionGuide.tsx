import { Html, Line } from '@react-three/drei';
import type { DragAlignmentGuide } from './dragSnap';
import { usePlacementAssist } from './placementAssist';

interface DragProjectionGuideProps {
  to: [number, number];
  floorY: number;
  width: number;
  depth: number;
  rotation: number;
  guides: DragAlignmentGuide[];
}

/** Figma-like floor-plane redlines: real edge distances in both directions. */
export function DragProjectionGuide({ to, floorY, width, depth, rotation, guides }: DragProjectionGuideProps) {
  const enabled = usePlacementAssist((state) => state.enabled);
  if (!enabled) return null;
  const y = floorY + 0.09;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const corners: [number, number, number][] = [
    [-width / 2, -depth / 2], [width / 2, -depth / 2],
    [width / 2, depth / 2], [-width / 2, depth / 2], [-width / 2, -depth / 2],
  ].map(([localX, localZ]) => [to[0] + localX * cos + localZ * sin, y, to[1] - localX * sin + localZ * cos]);

  return <group>
    <Line points={corners} color="#7595ad" lineWidth={1.5} transparent opacity={0.48} depthTest={false} renderOrder={1000} raycast={() => null} />
    {guides.filter((guide) => guide.kind !== 'grid' || guide.aligned).map((guide) => {
      const isDistanceGuide = guide.kind !== 'grid' && !guide.aligned;
      const isAisleGap = guide.kind === 'spacing';
      const labelPosition: [number, number, number] = [
        (guide.from[0] + guide.to[0]) / 2 + (guide.axis === 'z' ? 0.16 : 0),
        y + 0.16,
        (guide.from[1] + guide.to[1]) / 2 + (guide.axis === 'x' ? 0.16 : 0),
      ];
      return <group key={`${guide.axis}-${isDistanceGuide ? `distance-${guide.direction}` : guide.kind === 'grid' ? 'grid' : 'alignment'}`}>
        <Line
          points={[[guide.from[0], y, guide.from[1]], [guide.to[0], y, guide.to[1]]]}
          color={guide.kind === 'grid' ? '#6685b5' : isAisleGap ? '#a92f8d' : '#cf5a9c'}
          lineWidth={1.8}
          transparent
          opacity={guide.kind === 'grid' ? 0.58 : 0.8}
          depthTest={false}
          renderOrder={1001}
          raycast={() => null}
        />
        {isDistanceGuide && [guide.from, guide.to].map((point, endpoint) => <Line key={endpoint} points={guide.axis === 'x'
          ? [[point[0], y, point[1] - 0.1], [point[0], y, point[1] + 0.1]]
          : [[point[0] - 0.1, y, point[1]], [point[0] + 0.1, y, point[1]]]}
          color={isAisleGap ? '#a92f8d' : '#cf5a9c'} lineWidth={1.8} depthTest={false} renderOrder={1002} raycast={() => null} />)}
        {isDistanceGuide && <Html center position={labelPosition} style={{ pointerEvents: 'none' }}>
          <div className="min-w-[4.5rem] whitespace-nowrap rounded-md border border-slate-200/80 bg-slate-50/90 px-2 py-1 text-center text-xs font-medium tabular-nums text-slate-700 shadow-sm" aria-label={`Расстояние до ближайшего объекта: ${guide.distance.toFixed(2)} м`}>
            {guide.distance.toFixed(2)} м
          </div>
        </Html>}
      </group>;
    })}
  </group>;
}
