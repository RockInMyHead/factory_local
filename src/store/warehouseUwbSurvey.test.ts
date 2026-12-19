import { beforeEach, describe, expect, it } from 'vitest';
import { buildWarehouseSnapshotFromState, useWarehouseStore, type Warehouse2DPlan } from './warehouseStore';

const state = useWarehouseStore.getState;
const snapshot = () => buildWarehouseSnapshotFromState(state());
const survey: Warehouse2DPlan['uwbSurvey'] = {
  version: 1, tagId: 15, tagHeight: 0, centerX: 0.934, centerZ: 2.355,
  anchors: [
    { id: 21, x: 1.868, z: 0, height: 0 },
    { id: 22, x: 0.718, z: 4.711, height: 0 },
    { id: 23, x: 1.821, z: 4.308, height: 0 },
    { id: 24, x: 0, z: 0, height: 0 },
  ],
};

function drawing(): Warehouse2DPlan {
  return { roomId: state().activeRoomId, floorIndex: 0, width: 4, depth: 6, elements: [], updatedAt: new Date().toISOString() };
}

describe('room-specific UWB survey', () => {
  beforeEach(() => state().resetWarehouse());

  it('keeps the spatial mode and anchor elevations when editing a floor', () => {
    const plan=drawing(),key=plan.roomId+':0';
    const xyz={...survey,mode:'xyz' as const,anchors:survey.anchors.map((a,i)=>({...a,height:i%2 ? 2.4 : .3}))};
    state().applyServerSnapshot({...snapshot(),warehouse2DPlans:{[key]:{...plan,uwbSurvey:xyz}}});
    expect(state().warehouse2DPlans[key].uwbSurvey).toEqual(xyz);
    state().saveWarehouse2DPlan({...plan,width:5});
    expect(state().warehouse2DPlans[key].uwbSurvey).toEqual(xyz);
  });

  it('survives hydration and the planner save/convert cycle without a metadata field', () => {
    const plan = drawing(), key = plan.roomId + ':0';
    const original = { ...plan, uwbSurvey: survey };
    state().applyServerSnapshot({ ...snapshot(), warehouse2DPlans: { [key]: original } });
    expect(state().warehouse2DPlans[key].uwbSurvey).toEqual(survey);
    expect(state().warehouse2DPlans[key].uwbSurvey?.anchors).not.toBe(survey.anchors);
    const edited = { ...plan, width: 5 };
    state().saveWarehouse2DPlan(edited);
    state().convertWarehouse2DPlanTo3D(edited);
    state().applyServerSnapshot(JSON.parse(JSON.stringify(snapshot())));
    expect(state().warehouse2DPlans[key]).toMatchObject({ width: 5, uwbSurvey: survey });
  });

  it('never applies a room survey to a different floor, copy or fallback room', () => {
    const plan = drawing(), key = plan.roomId + ':0';
    state().updateWarehouseRoom(plan.roomId, { floors: 2 });
    state().saveWarehouse2DPlan({ ...plan, uwbSurvey: survey });
    const saved = state().warehouse2DPlans[key];
    expect(saved.uwbSurvey).toEqual(survey);
    state().saveWarehouse2DPlan({ ...saved, floorIndex: 1 });
    expect(state().warehouse2DPlans[plan.roomId + ':1'].uwbSurvey).toBeUndefined();
    state().applyServerSnapshot({ ...snapshot(), warehouse2DPlans: {
      'missing:0': { ...saved, roomId: 'missing' },
      [plan.roomId + ':3']: { ...saved, floorIndex: 3 },
    } });
    expect(Object.values(state().warehouse2DPlans).every(p => p.uwbSurvey === undefined)).toBe(true);
  });

  it('keeps the drawing when metadata or individual anchors are invalid', () => {
    const plan = drawing(), key = plan.roomId + ':0';
    for (const bad of [
      { ...survey, centerX: Infinity }, { ...survey, tagId: 1.5 },
      { ...survey, anchors: [...survey.anchors, survey.anchors[0]] },
      { ...survey, anchors: [{ id: 3, x: 0, z: 1, height: -1 }] },
    ]) {
      state().applyServerSnapshot({ ...snapshot(), warehouse2DPlans: { [key]: { ...plan, uwbSurvey: bad } } });
      expect(state().warehouse2DPlans[key]).toEqual(plan);
    }
  });
});
