import { ThreeEvent } from '@react-three/fiber';

const WOOD_COLORS = ['#b77b3a', '#c98f4e', '#d39b5a', '#ad7335', '#c58a49'];
const DAMAGED_WOOD = '#7f1d1d';

interface PalletModelProps {
  width: number;
  depth: number;
  height: number;
  damaged?: boolean;
  selected?: boolean;
  focusMode?: boolean;
  shadowsEnabled?: boolean;
  onClick?: (event: ThreeEvent<MouseEvent>) => void;
}

export function PalletModel({
  width,
  depth,
  height,
  damaged = false,
  selected = false,
  focusMode = false,
  shadowsEnabled = false,
  onClick,
}: PalletModelProps) {
  const safeW = Math.max(0.3, width);
  const safeD = Math.max(0.3, depth);
  const safeH = Math.max(0.08, height);
  const topBoardCount = 5;
  const topBoardGap = Math.min(0.035, safeD * 0.025);
  const topBoardDepth = Math.max(0.035, (safeD - topBoardGap * (topBoardCount - 1)) / topBoardCount);
  const topBoardHeight = Math.max(0.018, safeH * 0.24);
  const bottomBoardHeight = Math.max(0.016, safeH * 0.2);
  const blockHeight = Math.max(0.028, safeH - topBoardHeight - bottomBoardHeight);
  const blockW = Math.max(0.055, safeW * 0.16);
  const blockD = Math.max(0.055, safeD * 0.16);
  const boardW = Math.max(0.1, safeW * 0.98);
  const supportXs = [-safeW * 0.36, 0, safeW * 0.36];
  const supportZs = [-safeD * 0.36, 0, safeD * 0.36];
  const topY = safeH - topBoardHeight / 2;
  const blockY = bottomBoardHeight + blockHeight / 2;
  const bottomY = bottomBoardHeight / 2;
  const baseColor = focusMode ? '#cbd5e1' : damaged ? DAMAGED_WOOD : '#bd8243';

  return (
    <group onClick={onClick}>
      <mesh position={[0, safeH / 2, 0]}>
        <boxGeometry args={[safeW, safeH, safeD]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      {Array.from({ length: topBoardCount }, (_, index) => {
        const z = -safeD / 2 + topBoardDepth / 2 + index * (topBoardDepth + topBoardGap);
        return (
          <mesh key={`top-board-${index}`} castShadow={shadowsEnabled} receiveShadow={shadowsEnabled} position={[0, topY, z]}>
            <boxGeometry args={[boardW, topBoardHeight, topBoardDepth]} />
            <meshStandardMaterial
              color={focusMode ? '#d1d5db' : damaged ? DAMAGED_WOOD : WOOD_COLORS[index % WOOD_COLORS.length]}
              roughness={0.92}
              metalness={0}
              emissive={selected ? '#2563eb' : '#000000'}
              emissiveIntensity={selected ? 0.12 : 0}
            />
          </mesh>
        );
      })}

      {supportZs.map((z, index) => (
        <mesh key={`bottom-runner-${index}`} castShadow={shadowsEnabled} receiveShadow={shadowsEnabled} position={[0, bottomY, z]}>
          <boxGeometry args={[boardW, bottomBoardHeight, Math.max(0.035, safeD * 0.12)]} />
          <meshStandardMaterial color={baseColor} roughness={0.95} metalness={0} />
        </mesh>
      ))}

      {supportXs.flatMap((x, xIndex) =>
        supportZs.map((z, zIndex) => (
          <mesh key={`support-${xIndex}-${zIndex}`} castShadow={shadowsEnabled} receiveShadow={shadowsEnabled} position={[x, blockY, z]}>
            <boxGeometry args={[blockW, blockHeight, blockD]} />
            <meshStandardMaterial color={focusMode ? '#b6c0ce' : damaged ? '#991b1b' : '#a86f35'} roughness={0.98} metalness={0} />
          </mesh>
        )),
      )}

      {damaged && (
        <mesh position={[safeW * 0.18, safeH + 0.012, 0]} rotation={[0, 0, -0.16]} castShadow={shadowsEnabled}>
          <boxGeometry args={[safeW * 0.52, 0.018, Math.max(0.06, safeD * 0.12)]} />
          <meshStandardMaterial color="#fecaca" roughness={0.7} />
        </mesh>
      )}
    </group>
  );
}
