import { useRef, useMemo, useState } from 'react';
import { useFrame, ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import {
  useVirtualCompanyStore,
  ROLE_LABELS,
  type VWorker,
} from '@/store/virtualCompanyStore';
import { EW_SCENE } from '@/lib/editorialWarehouse';

const STATUS_LABELS: Record<string, string> = {
  idle: 'Свободен',
  working: 'Работает',
  moving: 'В пути',
};

function ThoughtParticles({ color }: { color: THREE.Color }) {
  const gRef = useRef<THREE.Group>(null);
  const phase = useRef(Math.random() * Math.PI * 2);
  useFrame((_, delta) => {
    if (!gRef.current) return;
    phase.current += delta * 1.4;
    gRef.current.rotation.y = phase.current;
  });
  return (
    <group ref={gRef} position={[0, 1.72, 0]}>
      {[0, 1, 2].map((i) => (
        <mesh key={i} position={[Math.cos((i * Math.PI * 2) / 3) * 0.28, Math.sin(i * 0.4) * 0.06, Math.sin((i * Math.PI * 2) / 3) * 0.28]}>
          <sphereGeometry args={[0.035, 8, 6]} />
          <meshBasicMaterial color={color} transparent opacity={0.55} depthWrite={false} />
        </mesh>
      ))}
    </group>
  );
}

function WorkerMesh({ worker }: { worker: VWorker }) {
  const groupRef = useRef<THREE.Group>(null);
  const prevPos = useRef<[number, number]>([...worker.position]);
  const bobRef = useRef(Math.random() * Math.PI * 2);
  const selectWorker = useVirtualCompanyStore((s) => s.selectWorker);
  const selectedId = useVirtualCompanyStore((s) => s.selectedWorkerId);
  const simulationRunning = useVirtualCompanyStore((s) => s.simulationRunning);
  const dataSource = useVirtualCompanyStore((s) => s.dataSource);
  const paperclipConnected = useVirtualCompanyStore((s) => s.paperclipConnected);
  const livePaperclipViz = dataSource === 'paperclip' && paperclipConnected;
  const isSelected = selectedId === worker.id;
  const [hovered, setHovered] = useState(false);

  const color = useMemo(() => new THREE.Color(worker.color), [worker.color]);
  const darkerColor = useMemo(() => new THREE.Color(worker.color).multiplyScalar(0.6), [worker.color]);

  useFrame((_, delta) => {
    if (!groupRef.current) return;

    const tx = worker.position[0];
    const tz = worker.position[1];
    const cx = groupRef.current.position.x;
    const cz = groupRef.current.position.z;
    const lerpF = 1 - Math.pow(0.001, delta);
    groupRef.current.position.x = cx + (tx - cx) * lerpF;
    groupRef.current.position.z = cz + (tz - cz) * lerpF;

    const isMoving = worker.targetPosition !== null;
    const paperclipLive =
      Boolean(worker.external && worker.currentTask && worker.status === 'working');
    bobRef.current += delta * (isMoving ? 8 : paperclipLive ? 3.2 : 1.5);
    const bobAmp = isMoving ? 0.06 : paperclipLive ? 0.045 : 0.02;
    groupRef.current.position.y = bobAmp * Math.sin(bobRef.current);

    if (isMoving) {
      const dx = tx - prevPos.current[0];
      const dz = tz - prevPos.current[1];
      if (Math.abs(dx) > 0.001 || Math.abs(dz) > 0.001) {
        const angle = Math.atan2(dx, dz);
        groupRef.current.rotation.y = angle;
      }
    }
    prevPos.current = [tx, tz];
  });

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    selectWorker(isSelected ? null : worker.id);
  };

  const headY = 1.45;
  const bodyH = 0.7;
  const bodyY = 0.65;
  const legH = 0.35;

  return (
    <group
      ref={groupRef}
      position={[worker.position[0], 0, worker.position[1]]}
      onClick={handleClick}
      onPointerOver={(e) => { e.stopPropagation(); setHovered(true); document.body.style.cursor = 'pointer'; }}
      onPointerOut={() => { setHovered(false); document.body.style.cursor = 'auto'; }}
    >
      {/* Head */}
      <mesh position={[0, headY, 0]} castShadow>
        <sphereGeometry args={[0.16, 12, 10]} />
        <meshStandardMaterial color="#f5d0b0" roughness={0.8} />
      </mesh>

      {/* Hard hat */}
      <mesh position={[0, headY + 0.14, 0]} castShadow>
        <cylinderGeometry args={[0.19, 0.19, 0.06, 10]} />
        <meshStandardMaterial color={color} roughness={0.4} metalness={0.1} />
      </mesh>
      <mesh position={[0, headY + 0.1, 0]}>
        <cylinderGeometry args={[0.13, 0.17, 0.08, 10]} />
        <meshStandardMaterial color={color} roughness={0.4} metalness={0.1} />
      </mesh>

      {/* Body */}
      <mesh position={[0, bodyY, 0]} castShadow>
        <capsuleGeometry args={[0.16, bodyH, 6, 10]} />
        <meshStandardMaterial color={darkerColor} roughness={0.7} metalness={0.05} />
      </mesh>

      {/* Legs */}
      <mesh position={[-0.08, legH / 2, 0]} castShadow>
        <capsuleGeometry args={[0.06, legH, 4, 6]} />
        <meshStandardMaterial color={EW_SCENE.workerLeg} roughness={0.85} />
      </mesh>
      <mesh position={[0.08, legH / 2, 0]} castShadow>
        <capsuleGeometry args={[0.06, legH, 4, 6]} />
        <meshStandardMaterial color={EW_SCENE.workerLeg} roughness={0.85} />
      </mesh>

      {/* Arms */}
      <mesh position={[-0.24, bodyY + 0.05, 0]} castShadow>
        <capsuleGeometry args={[0.05, 0.35, 4, 6]} />
        <meshStandardMaterial color={darkerColor} roughness={0.7} />
      </mesh>
      <mesh position={[0.24, bodyY + 0.05, 0]} castShadow>
        <capsuleGeometry args={[0.05, 0.35, 4, 6]} />
        <meshStandardMaterial color={darkerColor} roughness={0.7} />
      </mesh>

      {/* Selection ring */}
      {(isSelected || hovered) && (
        <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.35, 0.45, 24]} />
          <meshBasicMaterial
            color={isSelected ? '#0f172a' : '#94a3b8'}
            transparent
            opacity={0.7}
          />
        </mesh>
      )}

      {(simulationRunning || livePaperclipViz) && (worker.status === 'working' || worker.currentTask) && (
        <ThoughtParticles color={color} />
      )}

      {/* «Мысли» — пузырь над головой; Paperclip: без кнопки «Симуляция» */}
      {(simulationRunning || livePaperclipViz) && worker.thoughtLine && (
        <Html position={[0, 2.25, 0]} center distanceFactor={7} style={{ pointerEvents: 'none', width: 220 }}>
          <div
            style={{
              background: 'rgba(255,255,255,0.92)',
              border: '1px dashed rgba(148, 163, 184, 0.7)',
              borderRadius: 8,
              padding: '6px 10px',
              fontFamily: "'General Sans', sans-serif",
              fontSize: 10,
              fontStyle: 'italic',
              color: '#334155',
              lineHeight: 1.35,
              textAlign: 'center',
              boxShadow: '0 4px 14px rgba(0,0,0,0.35)',
              maxWidth: 220,
            }}
          >
            <span style={{ opacity: 0.7, fontSize: 9, letterSpacing: '0.12em', textTransform: 'uppercase', display: 'block', marginBottom: 3 }}>
              {worker.paperclipLiveThought ? 'Paperclip · run' : 'мысль'}
            </span>
            {worker.thoughtLine}
          </div>
        </Html>
      )}

      {/* Floating name label */}
      {(isSelected || hovered) && (
        <Html
          position={[0, 1.9, 0]}
          center
          distanceFactor={8}
          style={{ pointerEvents: 'none' }}
        >
          <div
            style={{
              background: 'rgba(255,255,255,0.92)',
              border: '1px solid rgba(226,232,240,0.9)',
              borderRadius: 4,
              padding: '4px 10px',
              whiteSpace: 'nowrap',
              fontFamily: "'General Sans', sans-serif",
              fontSize: 11,
              color: '#0f172a',
              textAlign: 'center',
              lineHeight: 1.4,
            }}
          >
            <div style={{ fontWeight: 600, letterSpacing: '0.04em' }}>{worker.name}</div>
            <div style={{ fontSize: 9, color: '#64748b', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
              {ROLE_LABELS[worker.role]}
            </div>
            <div
              style={{
                marginTop: 2,
                fontSize: 9,
                color: worker.status === 'working' ? '#16a34a' : worker.status === 'moving' ? '#d97706' : '#64748b',
              }}
            >
              {STATUS_LABELS[worker.status] || worker.status}
              {worker.currentTask && ` — ${worker.currentTask.title}`}
            </div>
          </div>
        </Html>
      )}
    </group>
  );
}

export const VirtualWorkers = () => {
  const workers = useVirtualCompanyStore((s) => s.workers);
  const tick = useVirtualCompanyStore((s) => s.tick);
  const shouldTick = useVirtualCompanyStore(
    (s) => s.simulationRunning || (s.dataSource === 'paperclip' && s.paperclipConnected),
  );

  const active = useVirtualCompanyStore(
    (s) => s.simulationRunning || s.dataSource === 'paperclip',
  );

  useFrame((_, delta) => {
    if (shouldTick) tick(delta);
  });

  if (!active) return null;

  return (
    <group>
      {workers.map((w) => (
        <WorkerMesh key={w.id} worker={w} />
      ))}
    </group>
  );
};
