import { memo, useEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Html, Line } from '@react-three/drei';
import { OrbitControls } from 'three-stdlib';
import * as THREE from 'three';
import { PalletModel } from '@/components/warehouse/PalletModel';
import { AdaptiveSceneResolution } from '@/components/warehouse/AdaptiveSceneResolution';
import { cameraFlightEase, cameraResponse } from '@/components/warehouse/cameraMotion';
import { getShelfLevelY, getShelfTotalHeight, type Shelf } from '@/store/warehouseStore';
import { buildDemoWarehouse } from '@/lib/demoWarehouse';
import { sampleActor, SHOWCASE_ACTORS, type ShowcaseActor, type Point } from './showcaseSimulation';

type SceneProps = {
  selectedId: string | null;
  running: boolean;
  roofVisible: boolean;
  routesVisible: boolean;
  labelsVisible: boolean;
  follow: boolean;
  overviewRequest: number;
  zoomRequest: { value: number; serial: number };
  onSelect: (id: string) => void;
  onReady: () => void;
  onNavigate: () => void;
};

function Solid({ position = [0, 0, 0], size, color, rotation = [0, 0, 0] }: { position?: Point; size: Point; color: string; rotation?: Point }) {
  return <mesh position={position} rotation={rotation} castShadow receiveShadow><boxGeometry args={size} /><meshStandardMaterial color={color} roughness={0.8} /></mesh>;
}

function Cargo({ position = [0, 0, 0] }: { position?: Point }) {
  return <group position={position}>
    <PalletModel width={1.05} depth={1.1} height={0.15} shadowsEnabled />
    {[0, 1].flatMap((layer) => [-0.27, 0.27].map((x) => <group key={`${layer}:${x}`}>
      <Solid position={[x, 0.41 + layer * 0.5, 0]} size={[0.51, 0.5, 1]} color={layer ? '#cba67d' : '#b89267'} />
      <Solid position={[x, 0.666 + layer * 0.5, 0]} size={[0.06, 0.005, 1]} color="#e1c39c" />
    </group>))}
  </group>;
}

/** Uses the warehouse's real shelf dimensions and tier calculations, with no editor handlers. */
function OverviewRack({ shelf }: { shelf: Shelf }) {
  const height = getShelfTotalHeight(shelf);
  const depth = shelf.depth ?? 1.2;
  return <group position={shelf.position} rotation={[0, shelf.rotation, 0]}>
    {[-1, 1].flatMap((x) => [-1, 1].map((z) => <Solid key={`${x}:${z}`} position={[x * (shelf.width / 2 - 0.04), height / 2, z * (depth / 2 - 0.04)]} size={[0.08, height, 0.08]} color="#507598" />))}
    {Array.from({ length: shelf.beamTiers }, (_, level) => <group key={level} position={[0, getShelfLevelY(shelf, level), 0]}>
      <Solid size={[shelf.width, 0.06, depth]} color="#7290ab" />
      <Solid position={[0, 0.035, depth / 2]} size={[shelf.width, 0.09, 0.04]} color="#dfb255" />
      {level < 3 && <Cargo position={[-0.6, 0.035, 0]} />}
    </group>)}
  </group>;
}

const Campus = memo(function Campus({ roofVisible }: { roofVisible: boolean }) {
  const shelves = useMemo(() => buildDemoWarehouse().shelves.slice(0, 6).map((shelf, index) => ({ ...shelf, position: [-16 + index % 3 * 6, 0, -8 + Math.floor(index / 3) * 6] as Point, beamTiers: 3, levelHeight: 1.5 })), []);
  return <group>
    <Solid position={[0, -0.24, 0]} size={[68, 0.4, 64]} color="#e9eff9" />
    <Solid position={[0, 0, 24.5]} size={[68, 0.025, 9]} color="#b0c5e8" />
    {Array.from({ length: 15 }, (_, index) => <Solid key={index} position={[-32 + index * 4.5, 0.021, 24.5]} size={[2.3, 0.008, 0.08]} color="#f4f8ff" />)}
    <Solid position={[-8, 0.035, -4]} size={[25, 0.07, 21]} color="#d9e4f2" />
    <Solid position={[-8, 3.7, -14]} size={[25, 7.4, 0.26]} color="#c5d8ed" />
    <Solid position={[-20.4, 3.7, -4]} size={[0.26, 7.4, 20]} color="#c5d8ed" />
    <Solid position={[4.4, 3.7, -4]} size={[0.26, 7.4, 20]} color="#e6edf5" />
    {[-17, -9, -1].map((x, index) => <group key={x}>
      {roofVisible && <>
        <Solid position={[x - 3, 3.7, 6]} size={[2, 7.4, 0.3]} color="#e4edf7" />
        <Solid position={[x, 6, 6]} size={[4, 2.8, 0.3]} color="#e4edf7" />
      </>}
      <Solid position={[x - 2, 2.5, 6.14]} size={[0.15, 5, 0.13]} color="#3472cd" />
      <Solid position={[x + 2, 2.5, 6.14]} size={[0.15, 5, 0.13]} color="#3472cd" />
      <Solid position={[x, 5, 6.14]} size={[4, 0.15, 0.13]} color="#3472cd" />
      <Html position={[x, 5.6, 6.3]} center zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}><span className="showcase-dock-label">0{index + 1}</span></Html>
      <Solid position={[x, 0.06, 9]} size={[4, 0.04, 5]} color="#d2e1f6" />
    </group>)}
    {roofVisible && <group>
      <Solid position={[-8, 7.45, -4]} size={[25.5, 0.26, 21]} color="#4380d9" />
      {[-12, -4, 4].map((z) => <Solid key={z} position={[-8, 7.61, z]} size={[18, 0.05, 1.1]} color="#88b5ed" />)}
    </group>}
    {!roofVisible && shelves.map((shelf) => <OverviewRack key={shelf.id} shelf={shelf} />)}
    <Solid position={[14, 2.8, -9]} size={[9, 5.6, 9]} color="#e7edf6" />
    <Solid position={[14, 5.65, -9]} size={[9.4, 0.22, 9.4]} color="#4a81cb" />
    {[11, 14, 17].flatMap((x) => [1.9, 4].map((y) => <Solid key={`${x}:${y}`} position={[x, y, -4.45]} size={[1.25, 1.2, 0.06]} color="#82b5dc" />))}
    {[-19, -15, -11, -7, -3, 1, 17, 21, 25].map((x) => <group key={x}>
      <Solid position={[x, 1, 19.7]} size={[0.06, 2, 0.06]} color="#88a0ba" />
      <Solid position={[x + 2, 1.8, 19.7]} size={[4, 0.04, 0.04]} color="#88a0ba" />
      <Solid position={[x + 2, 0.5, 19.7]} size={[4, 0.04, 0.04]} color="#88a0ba" />
    </group>)}
    {[[-26, -12], [-26, -3], [-26, 7], [24, -15], [25, -3], [26, 8], [-29, 17]].map(([x, z]) => <group key={`${x}:${z}`} position={[x, 0, z]}>
      <Solid position={[0, 1, 0]} size={[0.2, 2, 0.2]} color="#ac947b" />
      <mesh position={[0, 2.6, 0]} castShadow><sphereGeometry args={[1.1, 12, 10]} /><meshStandardMaterial color="#68ad92" roughness={0.9} /></mesh>
    </group>)}
    {[[7, 5], [9, 5], [-22, 10], [-22, 13]].map(([x, z]) => <Cargo key={`${x}:${z}`} position={[x, 0.1, z]} />)}
  </group>;
});

function VehicleModel({ actor }: { actor: ShowcaseActor }) {
  const truck = actor.kind === 'truck';
  return <group>
    <Solid position={[0, 0.6, 0]} size={[truck ? 2.3 : 1.3, 0.35, truck ? 5.9 : 2.2]} color="#465b71" />
    {[-1, 1].flatMap((side) => (truck ? [-1.9, 1.8] : [-0.65, 0.65]).map((z) => <mesh key={`${side}:${z}`} position={[side * (truck ? 1.12 : 0.63), 0.4, z]} rotation={[0, 0, Math.PI / 2]} castShadow><cylinderGeometry args={[truck ? 0.42 : 0.3, truck ? 0.42 : 0.3, 0.22, 12]} /><meshStandardMaterial color="#354359" /></mesh>))}
    {truck ? <>
      <Solid position={[0, 1.65, -0.7]} size={[2.3, 2.15, 4.1]} color="#f9fbff" />
      <Solid position={[1.16, 1.5, -0.7]} size={[0.012, 0.45, 3.4]} color={actor.color} />
      <Solid position={[0, 1.3, 2]} size={[2.2, 1.6, 1.65]} color={actor.color} />
      <Solid position={[0, 1.7, 2.84]} size={[1.75, 0.7, 0.03]} color="#b9def3" />
      <Solid position={[0, 2.14, 2]} size={[2.2, 0.15, 1.75]} color="#f9fbff" />
    </> : <>
      <Solid position={[0, 0.9, -0.5]} size={[1.3, 0.7, 1.3]} color={actor.color} />
      {[-0.55, 0.55].flatMap((x) => [-0.6, 0.45].map((z) => <Solid key={`${x}:${z}`} position={[x, 1.65, z]} size={[0.06, 1.35, 0.06]} color="#3b536a" />))}
      <Solid position={[0, 2.36, -0.05]} size={[1.4, 0.12, 1.3]} color="#3b536a" />
      <Solid position={[0, 1.6, 0.85]} size={[0.9, 2.6, 0.1]} color="#4c6379" />
      <Solid position={[0, 0.38, 1.4]} size={[1.05, 0.07, 1.4]} color="#6b8094" />
      <Cargo position={[0, 0.43, 1.55]} />
    </>}
  </group>;
}

function Actor({ actor, time, selected, labelsVisible, onSelect }: { actor: ShowcaseActor; time: MutableRefObject<number>; selected: boolean; labelsVisible: boolean; onSelect: (id: string) => void }) {
  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const quaternion = useMemo(() => new THREE.Quaternion(), []);
  const axis = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  useFrame((_, delta) => {
    if (!root.current || !body.current) return;
    const position = sampleActor(actor, time.current);
    root.current.position.set(position.x, 0.04, position.z);
    quaternion.setFromAxisAngle(axis, position.heading);
    body.current.quaternion.slerp(quaternion, cameraResponse(delta, 0.18));
  });
  return <group ref={root} onClick={(event) => { event.stopPropagation(); onSelect(actor.id); }}>
    <group ref={body}><VehicleModel actor={actor} /></group>
    {selected && <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}><ringGeometry args={[2.2, 2.35, 48]} /><meshBasicMaterial color="#4b87ef" transparent opacity={0.65} depthWrite={false} /></mesh>}
    {(selected || labelsVisible) && <Html position={[0, actor.kind === 'truck' ? 3.2 : 3.7, 0]} center zIndexRange={[20, 0]}>
      <button className={`showcase-marker ${selected ? 'is-selected' : ''}`} onClick={(event) => { event.stopPropagation(); onSelect(actor.id); }}><span />{actor.name}</button>
    </Html>}
  </group>;
}

function Camera({ selectedId, time, follow, overviewRequest, zoomRequest, onReady, onNavigate }: Pick<SceneProps, 'selectedId' | 'follow' | 'overviewRequest' | 'zoomRequest' | 'onReady' | 'onNavigate'> & { time: MutableRefObject<number> }) {
  const { camera, gl, size } = useThree();
  const controls = useMemo(() => new OrbitControls(camera, gl.domElement), [camera, gl]);
  const flight = useRef<{ from: THREE.Vector3; fromTarget: THREE.Vector3; to: THREE.Vector3; target: THREE.Vector3; elapsed: number } | null>(null);
  const target = useMemo(() => new THREE.Vector3(), []);
  const following = useRef(follow);
  useEffect(() => {
    controls.target.set(-3, 0, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.09;
    controls.minDistance = 7;
    controls.maxDistance = 120;
    controls.minPolarAngle = 0.22;
    controls.maxPolarAngle = Math.PI / 2 - 0.12;
    controls.zoomToCursor = true;
    controls.screenSpacePanning = false;
    controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    const interrupt = () => { flight.current = null; following.current = false; onNavigate(); };
    controls.addEventListener('start', interrupt);
    controls.update();
    onReady();
    return () => { controls.removeEventListener('start', interrupt); controls.dispose(); };
  }, [controls, onReady, onNavigate]);
  useEffect(() => {
    // Frame the scene in the free map area, accounting for the information panel.
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    const panelWidth = size.width > 1100 ? 338 : size.width > 720 ? 286 : 0;
    camera.setViewOffset(size.width, size.height, panelWidth / 2, 0, size.width, size.height);
    return () => camera.clearViewOffset();
  }, [camera, size.width, size.height]);
  useEffect(() => { following.current = follow; }, [follow, selectedId]);
  useEffect(() => {
    const actor = SHOWCASE_ACTORS.find((entry) => entry.id === selectedId);
    const position = actor ? sampleActor(actor, time.current) : { x: -3, z: 0 };
    const nextTarget = new THREE.Vector3(position.x, 0, position.z);
    const nextPosition = nextTarget.clone().add(actor ? new THREE.Vector3(14, 13, 18) : new THREE.Vector3(42, 38, 48));
    flight.current = { from: camera.position.clone(), fromTarget: controls.target.clone(), to: nextPosition, target: nextTarget, elapsed: 0 };
  }, [selectedId, overviewRequest, camera, controls, time]);
  useEffect(() => {
    if (!zoomRequest.serial) return;
    flight.current = null;
    camera.position.sub(controls.target).multiplyScalar(zoomRequest.value > 0 ? 0.8 : 1.25).add(controls.target);
    controls.update();
  }, [zoomRequest, camera, controls]);
  useFrame((_, delta) => {
    const activeFlight = flight.current;
    if (activeFlight) {
      activeFlight.elapsed += Math.min(delta, 0.05);
      const progress = Math.min(1, activeFlight.elapsed / 1.2);
      const eased = cameraFlightEase(progress);
      camera.position.lerpVectors(activeFlight.from, activeFlight.to, eased);
      controls.target.lerpVectors(activeFlight.fromTarget, activeFlight.target, eased);
      if (progress === 1) flight.current = null;
    } else if (following.current && selectedId) {
      const actor = SHOWCASE_ACTORS.find((entry) => entry.id === selectedId);
      if (actor) {
        const position = sampleActor(actor, time.current);
        target.set(position.x, 0, position.z).sub(controls.target).multiplyScalar(cameraResponse(delta, 0.3));
        controls.target.add(target);
        camera.position.add(target);
      }
    }
    controls.update();
  });
  return null;
}

function World(props: SceneProps) {
  const time = useRef(0);
  useFrame((_, delta) => { if (props.running && !document.hidden) time.current += Math.min(delta, 0.05); }, -1);
  const selected = SHOWCASE_ACTORS.find((actor) => actor.id === props.selectedId);
  return <>
    <AdaptiveSceneResolution />
    <color attach="background" args={['#e5edfa']} />
    <fog attach="fog" args={['#e5edfa', 85, 155]} />
    <ambientLight intensity={0.85} />
    <hemisphereLight args={['#edf5ff', '#a9bcd2', 1.2]} />
    <directionalLight position={[-22, 38, 18]} intensity={2.2} castShadow shadow-mapSize={[1024, 1024]} shadow-camera-left={-38} shadow-camera-right={38} shadow-camera-top={38} shadow-camera-bottom={-38} shadow-normalBias={0.06} />
    <Campus roofVisible={props.roofVisible} />
    {props.routesVisible && selected && <Line points={selected.route.map(([x, , z]) => [x, 0.13, z] as Point)} color="#357cf3" lineWidth={2.5} dashed dashSize={0.7} gapSize={0.45} />}
    {SHOWCASE_ACTORS.map((actor) => <Actor key={actor.id} actor={actor} time={time} selected={actor.id === props.selectedId} labelsVisible={props.labelsVisible} onSelect={props.onSelect} />)}
    <Camera {...props} time={time} />
  </>;
}

export const ShowcaseScene = memo(function ShowcaseScene(props: SceneProps) {
  return <Canvas shadows camera={{ position: [39, 38, 48], fov: 42, near: 0.1, far: 180 }} dpr={[1, 1.5]} gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05 }}><World {...props} /></Canvas>;
});
