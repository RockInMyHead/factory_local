import { Billboard, Html, Line } from '@react-three/drei';
import { useMemo } from 'react';
import { CatmullRomCurve3, DoubleSide, Path, Shape, Vector3 } from 'three';
import { useWarehouseStore } from '@/store/warehouseStore';
import { computeNavigationPath } from '@/lib/navigationPath';
import { EW_SCENE } from '@/lib/editorialWarehouse';

const ROUTE_Y = 0.11;
const PIN_LABEL_Y = 1.22;
const USER_MARKER_LABEL = String.fromCharCode(0x042f, 0x20, 0x0437, 0x0434, 0x0435, 0x0441, 0x044c);
const TARGET_MARKER_LABEL = String.fromCharCode(0x0426, 0x0435, 0x043b, 0x044c);

const PIN_EXTRUDE_OPTIONS = {
  depth: 0.14,
  bevelEnabled: true,
  bevelThickness: 0.025,
  bevelSize: 0.025,
  bevelSegments: 2,
  curveSegments: 18,
};

const PIN_SHAPE = (() => {
  const shape = new Shape();
  shape.moveTo(0, -0.58);
  shape.bezierCurveTo(-0.33, -0.2, -0.47, 0.04, -0.47, 0.34);
  shape.bezierCurveTo(-0.47, 0.71, -0.26, 0.98, 0, 0.98);
  shape.bezierCurveTo(0.26, 0.98, 0.47, 0.71, 0.47, 0.34);
  shape.bezierCurveTo(0.47, 0.04, 0.33, -0.2, 0, -0.58);

  const hole = new Path();
  hole.absellipse(0, 0.42, 0.16, 0.16, 0, Math.PI * 2, true);
  shape.holes.push(hole);

  return shape;
})();

const MapPinMarker = ({
  position,
  label,
  color,
  emissive,
  textClassName,
}: {
  position: [number, number];
  label: string;
  color: string;
  emissive: string;
  textClassName: string;
}) => (
  <group position={[position[0], 0, position[1]]}>
    <mesh position={[0, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <ringGeometry args={[0.16, 0.25, 48]} />
      <meshBasicMaterial color={color} transparent opacity={0.2} depthWrite={false} />
    </mesh>

    <mesh position={[0, 0.22, 0]}>
      <cylinderGeometry args={[0.018, 0.018, 0.42, 12]} />
      <meshBasicMaterial color={color} transparent opacity={0.55} />
    </mesh>

    <Billboard position={[0, 0.64, 0]}>
      <mesh position={[0, 0, -0.03]} scale={[0.43, 0.43, 0.43]} castShadow>
        <extrudeGeometry args={[PIN_SHAPE, PIN_EXTRUDE_OPTIONS]} />
        <meshStandardMaterial
          color={color}
          emissive={emissive}
          emissiveIntensity={0.35}
          roughness={0.4}
          side={DoubleSide}
        />
      </mesh>
    </Billboard>

    <Html position={[0, PIN_LABEL_Y, 0]} center transform={false} zIndexRange={[35, 0]} style={{ pointerEvents: 'none' }}>
      <div className={`whitespace-nowrap rounded-full border bg-white/95 px-3 py-1 font-['Inter'] text-[11px] font-black shadow-[0_12px_28px_rgba(15,23,42,0.18)] ${textClassName}`}>
        {label}
      </div>
    </Html>
  </group>
);

const UserLocationMarker = ({ position }: { position: [number, number] }) => (
  <MapPinMarker
    position={position}
    label={USER_MARKER_LABEL}
    color="#22c55e"
    emissive="#16a34a"
    textClassName="border-emerald-200 text-emerald-700"
  />
);

const TargetMarker = ({ position }: { position: [number, number] }) => (
  <MapPinMarker
    position={position}
    label={TARGET_MARKER_LABEL}
    color="#f97316"
    emissive="#ea580c"
    textClassName="border-orange-200 text-orange-700"
  />
);

export const NavigationRoute = () => {
  const user = useWarehouseStore((s) => s.navigationUserPosition);
  const target = useWarehouseStore((s) => s.navigationTargetPosition);
  const shelves = useWarehouseStore((s) => s.shelves);
  const floorZones = useWarehouseStore((s) => s.floorZones);
  const sceneObjects = useWarehouseStore((s) => s.sceneObjects);
  const gpsCurrent = useWarehouseStore((s) => s.gpsCurrent);
  const gpsHome = useWarehouseStore((s) => s.gpsHome);

  const { linePoints, warnColor } = useMemo(() => {
    if (!user || !target) return { linePoints: null as [number, number, number][] | null, warnColor: false };
    const { points, fallbackStraight } = computeNavigationPath(user, target, shelves, floorZones, sceneObjects);
    const lp = points.map(([x, z]) => [x, ROUTE_Y, z] as [number, number, number]);
    return { linePoints: lp, warnColor: fallbackStraight };
  }, [user, target, shelves, floorZones, sceneObjects]);

  const routeCurve = useMemo(() => {
    if (!linePoints || linePoints.length < 2) return null;
    return new CatmullRomCurve3(linePoints.map(([x, y, z]) => new Vector3(x, y, z)), false, 'centripetal', 0.15);
  }, [linePoints]);

  if (!user) return null;

  return (
    <group>
      {routeCurve && linePoints && (
        <>
          <mesh>
            <tubeGeometry args={[routeCurve, Math.max(12, linePoints.length * 8), warnColor ? 0.045 : 0.06, 10, false]} />
            <meshStandardMaterial
              color={warnColor ? '#f59e0b' : '#0ea5e9'}
              emissive={warnColor ? '#d97706' : '#0284c7'}
              emissiveIntensity={0.65}
              roughness={0.35}
              transparent
              opacity={0.9}
            />
          </mesh>
          <Line points={linePoints} color={warnColor ? '#fde047' : '#7dd3fc'} lineWidth={warnColor ? 4.5 : 5.5} />
          {warnColor && (
            <Line
              points={linePoints}
              color={EW_SCENE.routeWarn}
              lineWidth={3}
              dashed
              dashSize={0.35}
              gapSize={0.2}
            />
          )}
        </>
      )}

      <UserLocationMarker position={user} />

      {gpsHome && gpsCurrent && (
        <mesh position={[user[0], 0.02, user[1]]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[gpsCurrent.accuracy * 0.95, gpsCurrent.accuracy, 64]} />
          <meshBasicMaterial color="#22c55e" transparent opacity={0.3} />
        </mesh>
      )}

      {target && <TargetMarker position={target} />}
    </group>
  );
};
