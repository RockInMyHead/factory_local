import {describe, expect, it} from 'vitest';
import {frameKey, locate, planBounds, surveyedLayout, toDrawing} from './model';
import type {Warehouse2DPlan} from '@/store/warehouseStore';

const anchors = [
  {id:21,x:1.868,z:0,height:0}, {id:22,x:.7178394004282651,z:4.710619024628588,height:0},
  {id:23,x:1.8205467029911073,z:4.307738639309839,height:0}, {id:24,x:0,z:0,height:0}
];
const plan: Warehouse2DPlan = {
  roomId:'bench',floorIndex:0,width:3.368,depth:6.211,elements:[],updatedAt:'',
  uwbSurvey:{version:1,centerX:.934,centerZ:2.3555,tagId:15,tagHeight:0,anchors}
};
describe('shared measurement frame',()=>{
  it('uses the four-anchor bench fit only on coherent sweeps',()=>{
    const layout=surveyedLayout(plan)!, b=planBounds(plan);
    const r=anchors.map((a,i)=>({anchor_id:a.id, m:[3.33,1.85,1.46,3.7][i], age_ms:110-25*i}));
    const run=rs=>locate(layout.anchors,rs,0,true);
    const p=run([...r].reverse())!;
    const at=toDrawing(p.x,p.y,b);
    // Same drawing coordinates as the desktop estimator for this exact frame.
    expect(at.x).toBeCloseTo(1.48074848,6);
    expect(at.z).toBeCloseTo(3.23060943,6);
    expect(run(r.slice(0,3))).toBeNull();
    expect(run([{...r[0],age_ms:320},...r.slice(1)])).toBeNull();
    expect(run([...r.slice(0,3),{...r[3],m:5.7}])).toBeNull();
    const bad=anchors.map(a=>({anchor_id:a.id,m:Math.hypot(a.x-1.6,a.z-3),age_ms:10}));
    for (let i=0;i<4;i++) expect(run(bad.map((w,j)=>({...w,m:w.m + (i===j ? .5 : 0)})))).toBeNull();
  });
  it('uses the drawing axes and preserves measured distances',()=>{
    const b=planBounds(plan), layout=surveyedLayout(plan)!;
    expect(b.minX).toBeCloseTo(-.75,9);
    expect(b.minZ).toBeCloseTo(-.75,9);
    expect(b.maxX).toBeCloseTo(2.618,9);
    expect(b.maxZ).toBeCloseTo(5.461,9);
    for (const [i,j,expected] of [[21,22,4.849],[21,23,4.308],[21,24,1.868],[22,23,1.174],[22,24,4.765]]) {
      const a=layout.anchors.find(p=>p.id===i)!, c=layout.anchors.find(p=>p.id===j)!;
      expect(Math.hypot(a.x-c.x,a.y-c.y)).toBeCloseTo(expected,8);
    }
    for (const [x,z] of [[.28,.6],[.51,1.25],[1.3,2],[1.85,3.17],[1.7,4.01]]) {
      const ranges=anchors.map(a=>({anchor_id:a.id,m:Math.hypot(x-a.x,z-a.z),age_ms:30}));
      const point=locate(layout.anchors,ranges,layout.tagHeight)!;
      const at=toDrawing(point.x,point.y,b);
      expect(at.x).toBeCloseTo(x,6);
      expect(at.z).toBeCloseTo(z,6);
    }
  });
  it('leaves other plans alone and rejects invalid surveys',()=>{
    expect(surveyedLayout({...plan,uwbSurvey:undefined})).toBeNull();
    expect(surveyedLayout({...plan,uwbSurvey:{...plan.uwbSurvey!,anchors:[...anchors,anchors[0]]}})).toBeNull();
  });
  it('does not extend the track when a packet only refreshes the age',()=>{
    const f={tag_id:15,boot:'abc12345',wifi_connected:true,received_at:50,
       ranges:anchors.map(a=>({anchor_id:a.id,m:2,age_ms:100,seq:a.id+15}))};
    expect(frameKey({...f,received_at:51,ranges:[...f.ranges].reverse()})).toBe(frameKey(f));
    expect(frameKey({...f,boot:'aaa00011'})).not.toBe(frameKey(f));
    expect(frameKey({...f,ranges:f.ranges.map(r=>({...r,seq:r.seq+4}))})).not.toBe(frameKey(f));
  });
});
