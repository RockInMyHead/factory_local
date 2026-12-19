import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {readSurvey,receiver} from '../spatial/receiver.mjs';

const anchors=[[0,.3,0],[0,2.4,5],[2,.3,5],[2,2.4,0]].map(([x,y,z],i)=>({id:21+i,x,y,z}));
function rows(n,y=1.3,link='wifi',boot='b') {
    return anchors.map(a=>({
        id:a.id,d:Math.hypot(.7-a.x,y-a.y,2.3-a.z),tag:15,link,
        t:n*260+(a.id-21)*26,sweepId:n,
        ...(link==='wifi'?{tagSeq:4*n+a.id,boot}:{})
    }));
}
test('XYZ imports only four world-coordinate anchors, in consistent ID order',()=>{
    assert.deepEqual(readSurvey({layout:{mode:'xyz',anchors:anchors.toReversed()}}),anchors);
    assert.throws(()=>readSurvey({layout:{anchors}}));
    assert.throws(()=>readSurvey({mode:'xyz',anchors:anchors.map(a=>({...a,id:21}))}));
    assert.throws(()=>readSurvey({mode:'xyz',anchors:anchors.map(a=>({...a,y:NaN}))}));
    assert.throws(()=>readSurvey({mode:'xyz',anchors:anchors.map(a=>({...a,y:-1}))}));
});
test('XYZ follows true height for both host streams and resets on link or boot changes',()=>{
    const read=receiver(anchors);
    const first=read([...rows(0,.5),...rows(1,1.1)],400);
    assert.equal(first.trail.length,2);
    assert.ok(Math.abs(first.position.y-1.1)<1e-8);
    assert.ok(Math.abs(first.position.z-2.3)<1e-8);
    assert.equal(read(rows(1),401).trail.length,2);
    assert.equal(read(rows(2,1.3,'wifi','new'),620).trail.length,1);
    const usb=read(rows(3,0,'usb'),900);
    assert.equal(usb.trail.length,1);
    assert.ok(Math.abs(usb.position.y)<1e-8);
    assert.equal(usb.position.link,'usb');
    assert.equal(read([],2280).position,null);
});
test('XYZ rejects stale, skewed and mixed sweeps, marks partials and splits gaps',()=>{
    const read=receiver(anchors);
    assert.equal(read(rows(0),100).trail.length,1);
    assert.equal(read(rows(1).slice(1),350).holding,true);
    assert.equal(read(rows(2).slice(0,1),550).trail.length,1);
    const skewed=rows(3);skewed[3].t+=100;
    assert.equal(read(skewed,1000).trail.length,1);
    assert.equal(read(rows(4),2700).position,null);
    assert.equal(read(rows(11),3000).position.breakBefore,true);
    assert.equal(receiver(anchors.map(a=>({...a,y:1})))(rows(0),100).position,null);
});
