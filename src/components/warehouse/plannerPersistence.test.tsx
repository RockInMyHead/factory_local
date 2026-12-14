import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useWarehouseStore, buildWarehouseSnapshotFromState, type Warehouse2DPlan } from '@/store/warehouseStore';
import { useAuthStore, DEFAULT_COMPANY_FEATURES } from '@/store/authStore';
import { useWarehouseSync } from '@/hooks/useWarehouseSync';
import { attachElement, placeOpening, wallFromPoints } from './plannerGeometry';

function fixture(): Warehouse2DPlan {
  const state = useWarehouseStore.getState();
  const wall = wallFromPoints({ id: 'test-wall', kind: 'wall', label: 'Стена', x: 0, z: 0, width: 1, depth: 0.08, height: 2.7, rotation: 0 }, [0, 0], [5, 0]);
  const window = placeOpening({ id: 'test-window', kind: 'window', label: 'Окно', width: 1.2, depth: 0.08, height: 1.5, sillHeight: 0.85, flipped: true, x: 0, z: 0, rotation: 0 }, [2, 0], [wall])!;
  return { roomId: state.activeRoomId, floorIndex: 0, width: 20, depth: 20, elements: [wall, window], updatedAt: new Date().toISOString() };
}
describe('2D plan persistence and 3D conversion', () => {
  it('saves only the final zone shape after a long resize gesture', async () => {
    const snapshot = buildWarehouseSnapshotFromState(useWarehouseStore.getState());
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => snapshot });
    vi.stubGlobal('fetch', fetchMock);
    useAuthStore.setState({ user: { id: 9, login: 'test', role: 'director', companyId: 1, companyName: 'Test', companyFeatures: DEFAULT_COMPANY_FEATURES, permissions: ['view_warehouse', 'edit_warehouse'] } });
    const hook = renderHook(() => useWarehouseSync('zone-resize-token'));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    vi.useFakeTimers();
    try {
      act(() => {
        useWarehouseStore.setState({ floorZones: [{ id: 'zone', kind: 'storage', minX: 0, maxX: 4, minZ: 0, maxZ: 4 }] });
        useWarehouseStore.getState().setObjectRotationDragging(true);
        useWarehouseStore.getState().resizeFloorZone('zone', { maxX: 8 });
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
      expect(fetchMock.mock.calls.filter(call => call[1]?.method === 'PUT')).toHaveLength(0);
      act(() => {
        useWarehouseStore.getState().resizeFloorZone('zone', { maxX: 12 });
        useWarehouseStore.getState().setObjectRotationDragging(false);
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(800); });
      const saves = fetchMock.mock.calls.filter(call => call[1]?.method === 'PUT');
      expect(saves).toHaveLength(1);
      expect(JSON.parse(saves[0][1].body).floorZones[0].maxX).toBe(12);
      expect(useWarehouseStore.getState().floorZones[0].maxX).toBe(12);
    } finally { hook.unmount(); vi.useRealTimers(); }
  });
  beforeEach(() => useWarehouseStore.getState().resetWarehouse());
  afterEach(() => { vi.unstubAllGlobals(); useAuthStore.setState({ user: null }); });
  it('preserves an unfinished zone when a server snapshot arrives', () => {
    const snapshot = buildWarehouseSnapshotFromState(useWarehouseStore.getState());
    useWarehouseStore.getState().setZoneDrawFirstCorner([1, 2]);
    useWarehouseStore.getState().setZoneDrawCurrentPoint([4, 5]);
    useWarehouseStore.getState().applyServerSnapshot(snapshot);
    expect(useWarehouseStore.getState().zoneDrawFirstCorner).toEqual([1, 2]);
    expect(useWarehouseStore.getState().zoneDrawCurrentPoint).toEqual([4, 5]);
  });
  it('keeps thin walls and all opening properties through save and server normalization', () => {
    const plan = fixture();
    useWarehouseStore.getState().saveWarehouse2DPlan(plan);
    const snapshot = buildWarehouseSnapshotFromState(useWarehouseStore.getState());
    useWarehouseStore.getState().applyServerSnapshot(snapshot);
    const saved = useWarehouseStore.getState().warehouse2DPlans[`${plan.roomId}:0`];
    expect(saved.elements[0].depth).toBe(0.08);
    expect(saved.elements[1]).toMatchObject({ kind: 'window', hostWallId: 'test-wall', wallOffset: 2, height: 1.5, sillHeight: 0.85, flipped: true });
  });
  it('preserves architectural wall attachments after server hydration', () => {
    const plan = fixture();
    const column = attachElement({ ...plan.elements[0], id: 'column', kind: 'column', width: 0.4, depth: 0.4 }, [2, 0.2], plan.elements, 0.2);
    plan.elements.push(column);
    useWarehouseStore.getState().saveWarehouse2DPlan(plan);
    useWarehouseStore.getState().applyServerSnapshot(buildWarehouseSnapshotFromState(useWarehouseStore.getState()));
    const saved = useWarehouseStore.getState().warehouse2DPlans[`${plan.roomId}:0`];
    expect(saved.elements[2]).toMatchObject({ kind: 'column', hostWallId: 'test-wall', attachmentSide: 1, wallOffset: 2 });
  });
  it('actually hydrates 2D plans from the API response', async () => {
    const plan = fixture(), snapshot = buildWarehouseSnapshotFromState(useWarehouseStore.getState());
    snapshot.warehouse2DPlans = { [`${plan.roomId}:0`]: plan };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => snapshot }));
    useAuthStore.setState({ user: { id: 9, login: 'test', role: 'director', companyId: 1, companyName: 'Test', companyFeatures: DEFAULT_COMPANY_FEATURES, permissions: ['view_warehouse', 'edit_warehouse'] } });
    const hook = renderHook(() => useWarehouseSync('test-token'));
    await waitFor(() => expect(useWarehouseStore.getState().warehouse2DPlans[`${plan.roomId}:0`]?.elements).toHaveLength(2));
    hook.unmount();
  });
  it('cuts the wall into solids and repeated conversions do not duplicate architecture', () => {
    const plan = fixture();
    const manual = { id: 'manual-wall', kind: 'wall' as const, name: 'Manual', roomId: plan.roomId, floorIndex: 0, position: [12, 0, 0] as [number, number, number], rotation: 0, scale: [1, 1, 1] as [number, number, number] };
    useWarehouseStore.setState({ sceneObjects: [manual] });
    useWarehouseStore.getState().convertWarehouse2DPlanTo3D(plan);
    const first = useWarehouseStore.getState().sceneObjects;
    const wallPieces = first.filter(o => o.id.includes('test-wall:'));
    expect(wallPieces.reduce((v, o) => v + o.sizeW! * o.sizeH! * o.sizeD!, 0)).toBeCloseTo((5 * 2.7 - 1.2 * 1.5) * 0.08, 6);
    useWarehouseStore.getState().convertWarehouse2DPlanTo3D(plan);
    expect(useWarehouseStore.getState().sceneObjects).toHaveLength(first.length);
    expect(useWarehouseStore.getState().sceneObjects.find(o => o.id === manual.id)).toEqual(manual);
  });
  it('promotes older 3D walls into editable 2D walls without changing their geometry', () => {
    const roomId = useWarehouseStore.getState().activeRoomId;
    useWarehouseStore.setState({ sceneObjects: [{
      id: 'old-wall', kind: 'wall', name: 'Стена', roomId, floorIndex: 0,
      position: [4, 0, 6], rotation: Math.PI / 4, scale: [1, 1, 1],
      sizeW: 5, sizeD: 0.24, sizeH: 2.1,
    }] });
    const plan = useWarehouseStore.getState().promoteLegacyWallsTo2DPlan(roomId, 0)!;
    expect(plan.elements).toHaveLength(1);
    expect(plan.elements[0]).toMatchObject({ kind: 'wall', x: 4, z: 6, width: 5, depth: 0.24, height: 2.1, rotation: -Math.PI / 4 });
    useWarehouseStore.getState().convertWarehouse2DPlanTo3D(plan);
    const objects = useWarehouseStore.getState().sceneObjects.filter(row => row.kind === 'wall');
    expect(objects).toHaveLength(1);
    expect(objects[0].id).toBe(`plan2d:${roomId}:0:old-wall:0`);
    expect(useWarehouseStore.getState().setSceneObjectPosition(objects[0].id, [5, 7])).toBe(true);
    expect(useWarehouseStore.getState().warehouse2DPlans[`${roomId}:0`].elements[0]).toMatchObject({ x: 5, z: 7 });
  });
  it('moves every 3D fragment of a 2D wall with an opening as one wall', () => {
    const plan = fixture();
    useWarehouseStore.getState().saveWarehouse2DPlan(plan);
    useWarehouseStore.getState().convertWarehouse2DPlanTo3D(plan);
    const prefix = `plan2d:${plan.roomId}:0:test-wall:`;
    const before = useWarehouseStore.getState().sceneObjects.filter(o => o.id.startsWith(prefix));
    expect(before.length).toBeGreaterThan(1);
    const first = before[0];
    expect(useWarehouseStore.getState().setSceneObjectPosition(first.id, [first.position[0] + 2, first.position[2] + 3], true)).toBe(true);
    const after = useWarehouseStore.getState().sceneObjects.filter(o => o.id.startsWith(prefix));
    expect(after).toHaveLength(before.length);
    for (let i = 0; i < before.length; i++) {
      expect(after.find(o => o.id === before[i].id)?.position[0]).toBeCloseTo(before[i].position[0] + 2);
      expect(after.find(o => o.id === before[i].id)?.position[2]).toBeCloseTo(before[i].position[2] + 3);
    }
    expect(useWarehouseStore.getState().warehouse2DPlans[`${plan.roomId}:0`].elements[0].x).toBeCloseTo(plan.elements[0].x + 2);
    const opening = useWarehouseStore.getState().warehouse2DPlans[`${plan.roomId}:0`].elements.find(row => row.id === 'test-window')!;
    expect(opening.x).toBeCloseTo(plan.elements[1].x + 2);
    expect(opening.z).toBeCloseTo(plan.elements[1].z + 3);
  });
});
