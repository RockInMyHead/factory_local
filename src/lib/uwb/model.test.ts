import { describe, expect, it } from 'vitest';
import { emptyLayout, freshRanges, fromDrawing, heatmap, initialPlanKey, locate, parseFrame, planBounds, readLayout, toDrawing, trajectorySegments, type Anchor, type TrackPoint } from './model';
import type { Warehouse2DPlan } from '@/store/warehouseStore';
const anchors:Anchor[]=[{id:1,x:0,y:0,z:2},{id:2,x:10,y:0,z:2},{id:11,x:0,y:10,z:2},{id:13,x:10,y:10,z:2}];
const distances=(x:number,y:number,z=1.2)=>anchors.map(a=>({anchor_id:a.id,m:Math.hypot(x-a.x,y-a.y,z-a.z),age_ms:10}));
const frame=()=>parseFrame({tag_id:0,wifi_connected:true,ranges:distances(3,4)});
const plan:Warehouse2DPlan={roomId:'a',floorIndex:0,width:20,depth:20,elements:[],updatedAt:'2026-11-12T10:00:00Z'};
const point=(x:number,y:number,at:number):TrackPoint=>({x,y,at,rms:0,approximate:false,anchors:4});
describe('UWB protocol and freshness',()=>{
  it('accepts FIX45 anchor IDs and never replaces malformed distances with zero',()=>{
    expect(frame().tag_id).toBe(0);
    for(const ranges of [[{anchor_id:1,m:0,age_ms:0}],[{anchor_id:45,m:1,age_ms:0}],[{anchor_id:1,m:1,age_ms:-1}],[{anchor_id:1,m:1,age_ms:0},{anchor_id:1,m:2,age_ms:0}]])expect(()=>parseFrame({tag_id:0,wifi_connected:true,ranges})).toThrow();
    expect(()=>parseFrame({tag_id:-1,wifi_connected:true,ranges:[]})).toThrow();
  });
  it('counts radio age, cached bridge age and elapsed browser time together',()=>{
    const sample={frame:{...frame(),received_at:100},receivedAt:102000};
    expect(freshRanges(sample,102000)).toHaveLength(4);
    expect(freshRanges(sample,102000,1500)).toEqual([]);
    expect(freshRanges({...sample,receivedAt:101000},101485,1500)).toHaveLength(4);
    expect(freshRanges({...sample,receivedAt:101000},101500,1500)).toEqual([]);
    expect(freshRanges(sample,103000)).toEqual([]);
    expect(freshRanges({frame:{...frame(),connected:false},receivedAt:1000},1000)).toEqual([]);
    expect(freshRanges({frame:{...frame(),wifi_connected:false},receivedAt:1000},1000)).toEqual([]);
    expect(freshRanges({frame:frame(),receivedAt:1000},4000)).toEqual([]);
  });
  it('passes radio metrics without rescaling and tolerates old frames and missing diagnostics',()=>{
    const [range]=distances(3,4);
    const radio={rx:-70.5,fp:-93.2,q:50.4};
    const parse=(fields:object)=>parseFrame({tag_id:15,wifi_connected:true,ranges:[{...range,...fields}]}).ranges[0];
    expect(parse(radio)).toEqual({...range,...radio});
    expect(parse({})).toEqual(range);
    expect(parse({rx:NaN,fp:-Infinity,q:'50'})).toEqual(range);
    expect(parse({rx:0,fp:0,q:0})).toEqual(range);
    expect(parse({rx:-200.1,fp:1,q:10000.1})).toEqual(range);
    expect(parse({...radio,q:-1})).toEqual({...range,rx:radio.rx,fp:radio.fp});
  });
});
describe('range positioning',()=>{
  it('recovers known positions including height difference and outside-plan coordinates',()=>{
    for(const [x,y] of [[3,4],[0,0],[15,-2]]){const p=locate(anchors,distances(x,y),1.2)!;expect(p.x).toBeCloseTo(x,4);expect(p.y).toBeCloseTo(y,4);expect(p.rms).toBeLessThan(.001);expect(p.approximate).toBe(false);}
  });
  it('requires three placed non-collinear anchors and ignores unrelated IDs',()=>{
    expect(locate(anchors,distances(3,4).slice(0,2),1.2)).toBeNull();
    expect(locate(anchors,[...distances(3,4).slice(0,2),{anchor_id:44,m:5,age_ms:0}],1.2)).toBeNull();
    expect(locate(anchors.map((a,i)=>({...a,x:i,y:0})),distances(3,4),1.2)).toBeNull();
  });
  it('keeps inconsistent measurements visible with an approximate flag and RMS',()=>{
    const p=locate(anchors,anchors.map(a=>({anchor_id:a.id,m:.1,age_ms:0})),1.2)!;
    expect(p).not.toBeNull();expect(p.approximate).toBe(true);expect(p.rms).toBeGreaterThan(1);
  });
});
describe('drawing and session boundaries',()=>{
  it('selects only the active room/floor, never an unrelated first plan',()=>{
    expect(initialPlanKey({warehouse2DPlans:{a:plan},activeRoomId:'other'})).toBe('');
    expect(initialPlanKey({warehouse2DPlans:{a:plan},activeRoomId:'a',activeFloorIndex:1})).toBe('');
    expect(initialPlanKey({warehouse2DPlans:{a:plan},activeRoomId:'a',activeFloorIndex:0})).toBe('a');
  });
  it('preserves metre coordinates and accounts for rotated drawing corners',()=>{
    const b=planBounds({...plan,elements:[{id:'wall',kind:'wall',label:'wall',x:12,z:0,width:10,depth:.2,rotation:Math.PI/2}]});
    expect(b.maxX).toBeCloseTo(12.1);const drawn=toDrawing(3,4,b);expect(fromDrawing(drawn.x,drawn.z,b)).toEqual({x:3,y:4});
    expect(toDrawing(0,0,b)).toEqual({x:b.minX,z:b.maxZ});
  });
  it('rejects corrupted and duplicate anchor layouts',()=>{
    expect(readLayout({...emptyLayout(),anchors})).toEqual({...emptyLayout(),anchors});
    expect(()=>readLayout({...emptyLayout(),anchors:[anchors[0],anchors[0]]})).toThrow();
    expect(()=>readLayout({...emptyLayout(),tagHeight:NaN})).toThrow();
  });
  it('counts dwell time rather than point count and does not connect radio gaps',()=>{
    const points=[point(.1,.1,0),point(.2,.2,1000),point(1,1,2000),point(5,5,12000),point(5,5,13000)];
    expect(heatmap(points)).toEqual([{x:0,y:0,seconds:2},{x:5,y:5,seconds:1}]);
    expect(trajectorySegments(points).map(g=>g.length)).toEqual([3,2]);
  });
});
