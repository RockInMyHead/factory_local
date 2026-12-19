import {describe,it,expect} from 'vitest';
import {solveSpatial,spatialLayoutIssue,updateSpatial} from '../../../shared/uwbSpatial.mjs';
import {asSpatialAnchor,geometryWarning,parseFrame,planBounds,readWorldLayout,spatialSurvey,stepBenchBatch,surveyedLayout,toDrawing,visibleBench,worldAnchors} from './model';
const anchors=[[0,.3,0],[0,2.4,5],[2,.3,5],[2,2.4,0]].map(([x,y,z],i)=>({id:21+i,x,y,z}));
const sample=(x=.8,y=1.3,z=2.1,source=anchors)=>source.map(a=>({...a,m:Math.hypot(x-a.x,y-a.y,z-a.z)}));
const plan={roomId:'room',floorIndex:0,width:6,depth:12,elements:[],updatedAt:'2026-12-17'};
const bounds=planBounds(plan);
const layout=readWorldLayout({mode:'xyz',anchors,tagHeight:80,stillSeconds:30,signalSeconds:6},bounds);
const snap=(t,seq,height=1.3)=>({receivedAt:t+100,frame:parseFrame({
  tag_id:15,boot:'12345678',wifi_connected:true,received_at:(t+100)/1000,
  ranges:sample(.8,height).map((a,i)=>({anchor_id:a.id,seq:seq+i,m:a.m,age_ms:100-22*i}))
})});
const batch=(s,prev=null)=>stepBenchBatch(layout.anchors,80,s,prev,{},'xyz');
describe('XYZ sphere fits',()=>{
  it('resolves all three independent axes at floor level, inside and outside the anchor tetrahedron',()=>{
    for(const x of [.03,1,1.9]) for(const y of [0,.45,1.8,2.8]) for(const z of [.2,2.5,4.7]){
      const p=solveSpatial(sample(x,y,z).reverse());
      expect(Math.hypot(p.x-x,p.y-y,p.z-z)).toBeLessThan(1e-8);
      expect(p.rms).toBeLessThan(1e-8);
    }
    const translated=sample().map(a=>({...a,x:a.x-2000,z:a.z+7000}));
    const p=solveSpatial(translated);
    expect(p.x).toBeCloseTo(-1999.2,8);
    expect(p.z).toBeCloseTo(7002.1,8);
    expect(solveSpatial(sample(.8,-.25))).toBeNull();
  });
  it('refines noisy slant distances and keeps residuals in original metres',()=>{
    const extra=[...anchors,{id:25,x:.65,y:3,z:2.5}];
    const rows=sample(.5,1.4,2.2,extra).map((a,i)=>({...a,m:a.m+[.02,-.01,-.02,.04,.035][i]}));
    const p=solveSpatial(rows);
    expect(Math.hypot(p.x-.5,p.y-1.4,p.z-2.2)).toBeLessThan(.10);
    expect(Math.hypot(...p.residuals)/Math.sqrt(5)).toBeCloseTo(p.rms,10);
    rows.forEach((v,i)=>expect(Math.hypot(p.x-v.x,p.y-v.y,p.z-v.z)-v.m).toBeCloseTo(p.residuals[i],10));
  });
  it('rejects flat and tilted coplanar arrays, nearly flat layouts, duplicate IDs and invalid readings',()=>{
    for(const yy of [a=>1,a=>1+.1*a.x+.2*a.z,a=>1+(a.id===24?.001:0)]){
      const flat=anchors.map(a=>({...a,y:yy(a)}));
      expect(spatialLayoutIssue(flat)).toMatch(/плоскости/);
      expect(solveSpatial(sample(1,1,2,flat))).toBeNull();
    }
    expect(solveSpatial(sample().slice(1))).toBeNull();
    expect(solveSpatial(sample().map(a=>({...a,id:1})))).toBeNull();
    for(const m of [NaN,-.1,0,Infinity,8]) {
      const bad=sample();bad[0].m=m;expect(solveSpatial(bad)).toBeNull();
    }
  });
  it('does not trust a near-mirror ambiguity even with small local GDOP',()=>{
    const shallow=anchors.map(a=>({...a,y:a.y<1 ? 1.74 : 1.86}));
    const below=sample(1,.8,2.5,shallow),above=sample(1,2.8,2.5,shallow);
    expect(Math.max(...below.map((p,i)=>Math.abs(p.m-above[i].m)))).toBeLessThan(.042);
    expect(solveSpatial(below)).toBeNull();
    expect(solveSpatial(above)).toBeNull();
    const weak=anchors.map(a=>({...a,y:a.y<1 ? 1.6 : 2}));
    expect(solveSpatial(sample(1,.8,2.5,weak)).approximate).toBe(true);
  });
  it('uses the original axes when importing, saving and reloading the floor',()=>{
    expect(worldAnchors(layout,bounds)).toEqual(anchors);
    expect(geometryWarning(layout)).toBeNull();
    const uwbSurvey=spatialSurvey(plan,layout,15);
    expect(uwbSurvey.tagHeight).toBe(0);
    expect(uwbSurvey.anchors[1]).toEqual({id:22,x:0,z:5,height:2.4});
    const restored=surveyedLayout({...plan,uwbSurvey});
    expect(restored.mode).toBe('xyz');
    expect(restored.anchors.map(asSpatialAnchor)).toEqual(layout.anchors.map(asSpatialAnchor));
    expect(()=>readWorldLayout({...layout,anchors:[{id:1,x:0,y:-1,z:0}]},bounds)).toThrow();
    expect(()=>spatialSurvey(plan,layout,NaN)).toThrow();
  });
  it('consumes fresh sweeps in time order, ignores duplicates and arbitrary fixed tag height',()=>{
    const a=snap(10000,11,.2), b=snap(10300,15,1.75);
    const s={...b,recent:[b.frame,a.frame,a.frame]};
    const out=batch(s);
    expect(out).toHaveLength(2);
    expect(out[0].track.point.height).toBeCloseTo(.2,8);
    const last=out[1].track;
    expect(last.point.height).toBeCloseTo(1.75,8);
    const d=toDrawing(last.point.x,last.point.y,bounds);
    expect(d.x).toBeCloseTo(.8,8);expect(d.z).toBeCloseTo(2.1,8);
    expect(batch(s,last)).toHaveLength(0);
    const partial=snap(10500,19);partial.frame.ranges.pop();
    expect(batch(partial,last)).toEqual([]);
    expect(visibleBench(last,partial,11799)).toBe(last.point);
    expect(visibleBench(last,partial,11800)).toBeNull();
    const skew=snap(11000,23);skew.frame.ranges[0].age_ms=270;
    expect(batch(skew,last)).toEqual([]);
    const late=snap(11000,23);late.receivedAt+=1600;
    expect(batch(late,last)).toEqual([]);
    expect(batch(snap(13000,27),last)[0].track.point.breakBefore).toBe(true);
    const reboot=snap(13000,1);reboot.frame.boot='87654321';
    expect(batch(reboot,last)[0].track.point.breakBefore).toBe(true);
    const dup=sample().map((a,i)=>({...a,seq:11+i}));
    const p=updateSpatial(dup,12000,'same',null);
    expect(updateSpatial(dup,12100,'same',p)).toBeNull();
  });
});
