import {describe,expect,it} from 'vitest';
import {heatmap,parseFrame,stepBench,stepBenchBatch,trajectorySegments,visibleBench,type BenchTrack} from './model';

const anchors=[[1.868,0],[.718,4.711],[1.821,4.308],[0,0]].map(([x,y],i)=>({id:21+i,x,y,z:0}));
function make(at:number,seq:number,y=3,raw=y,boot='0000abcd'){
    return {receivedAt:at+250,frame:parseFrame({
        tag_id:15,boot,wifi_connected:true,received_at:(at+150)/1000,
        ranges:anchors.map((a,i)=>({
            anchor_id:a.id,seq:seq+i,age_ms:150-25*i,
            m:Math.hypot(1-a.x,y-a.y),raw_m:Math.hypot(1-a.x,raw-a.y)
        }))
    })};
}
const step=(sample:ReturnType<typeof make>,prev:BenchTrack|null=null)=>stepBench(anchors,0,sample,prev);
describe('measured time and route continuity',()=>{
    it('uses the earliest device sample, tracks motion and ignores repeated or older sequences',()=>{
        const a=step(make(10000,1))!;
        expect(a.point.at).toBe(10000);
        const b=step(make(10280,5,3,3.3),a)!;
        expect(b.point.y).toBeGreaterThan(3.2);
        expect(b.point.breakBefore).toBe(false);
        expect(step(make(10300,5),b)).toBeNull();
        expect(step(make(10400,1),b)).toBeNull();
        expect(step(make(10270,9),b)).toBeNull();
        const wrong=make(10560,9);
        wrong.frame.ranges[3].seq=9;
        expect(step(wrong,b)).toBeNull();
    });
    it('a partial sweep cannot extend the age of a previous position or start a route',()=>{
        const a=step(make(10000,1))!;
        const partial=make(10500,5);
        partial.frame.ranges.pop();
        expect(step(partial,a)).toBeNull();
        expect(visibleBench(a,partial,11499)).toEqual(a.point);
        expect(visibleBench(a,partial,11500)).toBeNull();
        expect(visibleBench(a,make(10500,1,3,3,'000000ff'),11000)).toBeNull();
        const old=make(10000,5);
        old.receivedAt=11600;
        expect(step(old)).toBeNull();
    });
    it('reboot and missing sweeps never create fake lines or dwell time',()=>{
        const a=step(make(10000,1))!;
        const b=step(make(10280,5),a)!;
        const c=step(make(11900,9),b)!;
        const d=step(make(12180,1,3,3.4,'000000ff'),c)!;
        const points=[a.point,b.point,c.point,d.point];
        expect(trajectorySegments(points).map(s=>s.length)).toEqual([2,1,1]);
        expect(heatmap(points).reduce((s,c)=>s+c.seconds,0)).toBeCloseTo(.28);
    });
});

describe('range discontinuities on the plan',()=>{
    it('marks a three-link displacement without hiding any of the four circles',()=>{
        let track:BenchTrack|null=null;
        for(let i=0;i<5;i++)track=step(make(10000+280*i,1+4*i),track);
        const spike=make(11400,21);
        const row=spike.frame.ranges[1];
        row.m-=.35;
        row.raw_m=row.m;
        const batch=stepBenchBatch(anchors,0,spike,track);
        expect(batch).toHaveLength(1);
        const {track:next,ranges}=batch[0];
        expect(next.point).toMatchObject({excludedAnchor:22,anchors:3,approximate:true});
        expect(next.point.rms).toBeCloseTo(.175);
        expect(ranges).toHaveLength(4);
        expect(ranges[1].m).toBe(row.m);
        const recovered=step(make(11680,25),next)!;
        expect(recovered.point.anchors).toBe(4);
        expect(recovered.point.excludedAnchor).toBeUndefined();
    });
});

describe('signed tag history',()=>{
    const batch=(latest:ReturnType<typeof make>, recent:ReturnType<typeof make>['frame'][], prior:BenchTrack|null=null)=>
        stepBenchBatch(anchors,0,{...latest,recent},prior).map(r=>r.track);
    it('replays each measured sweep exactly once, including overlap with the next GET and current frame',()=>{
        const [a,b,c,d]=[0,1,2,3].map(i=>make(10000+i*170,4*i+1,3+i*.05));
        const first=batch(c,[b.frame,c.frame,a.frame,b.frame]);
        const second=batch(d,[a.frame,b.frame,c.frame],first.at(-1));
        const tracks=[...first,...second];
        const points=tracks.map(t=>t.point);
        expect(points.map(p=>p.at)).toEqual([10000,10170,10340,10510]);
        expect(heatmap(points).reduce((s,c)=>s+c.seconds,0)).toBeCloseTo(.51);
        expect(trajectorySegments(points)).toHaveLength(1);
        expect(batch(d,[b.frame,c.frame,d.frame],second[0])).toEqual([]);
        const asSingle=step(d,step(c,step(b,step(a))));
        expect(second[0]).toEqual(asSingle);
        expect(stepBenchBatch(anchors,0,a,null)[0].track).toEqual(step(a));
    });
    it('a partial newest frame keeps the newest complete fix only until its original expiry',()=>{
        const a=make(10000,1),b=make(10250,5),partial=make(10500,9);
        partial.frame.ranges.pop();
        const updates=batch(partial,[a.frame,b.frame,partial.frame]);
        expect(updates.map(t=>t.point.at)).toEqual([10000,10250]);
        const last=updates.at(-1)!;
        expect(visibleBench(last,partial,11749)).toEqual(last.point);
        expect(visibleBench(last,partial,11750)).toBeNull();
        expect(batch(partial,[a.frame,b.frame],last)).toEqual([]);
        const offline={...partial,frame:{...partial.frame,wifi_connected:false}};
        expect(batch(offline,[b.frame])).toEqual([]);
    });
    it('refuses stale, mismatched and malformed history while processing independent valid frames',()=>{
        const stale=make(10000,1),good=make(10001,5),latest=make(11250,25);
        const wrong=make(10450,9),bad=make(10650,13),invalid=make(10850,17),other=make(11050,21,3,3,'000000ff');
        wrong.frame.tag_id=16;
        bad.frame.ranges[1].anchor_id=21;
        invalid.frame.received_at=undefined;
        const tracks=batch(latest,[stale.frame,wrong.frame,bad.frame,invalid.frame,other.frame,good.frame]);
        expect(tracks.map(t=>t.point.at)).toEqual([10001,11250]);
        const reboot=make(11500,1,3,3,'000000ff');
        const after=batch(reboot,[latest.frame],tracks.at(-1));
        expect(after).toHaveLength(1);
        expect(after[0].point.breakBefore).toBe(true);
    });
    it('keeps receiver timing when the cached head has a new delay estimate',()=>{
        const original=make(10000,1);
        const cached=make(10100,1);
        cached.frame.ranges.forEach(r=>r.age_ms+=127);
        cached.frame.ranges.reverse();
        expect(batch(cached,[original.frame])[0].point.at).toBe(10000);
        const offline={...original.frame,wifi_connected:false};
        expect(batch(cached,[offline])[0].point.at).toBe(9973);
    });
    it('keeps the original age on a repeated sequence and accepts rollover',()=>{
        const a=make(10000,0xfffffffc),b=make(10180,1),c=make(10360,1);
        const first=batch(b,[a.frame,b.frame]);
        expect(first.map(r=>r.point.at)).toEqual([10000,10180]);
        expect(batch(c,[c.frame],first.at(-1))).toEqual([]);
    });
});
