import { spatialLayoutIssue, updateSpatial } from '../../../shared/uwbSpatial.mjs';

export const ids = [21,22,23,24];
export const axes = ['x','y','z'];
export function readSurvey(raw) {
    const s = raw?.layout ?? raw;
    if (s?.mode !== 'xyz' || s.anchors?.length !== 4 || !Array.isArray(s.anchors))
        throw Error('Выберите файл XYZ с якорями 21–24.');
    return ids.map(id=>{
        const a=s.anchors.find(item=>item?.id===id);
        if (!a || !axes.every(k=>Number.isFinite(a[k]) && Math.abs(a[k])<=10000) || a.y<0 || a.y>100)
            throw Error('Проверьте три координаты якоря №'+id+'.');
        return {id,x:a.x,y:a.y,z:a.z};
    });
}

const maxAge=1500;
export function receiver(anchors) {
    const issue=spatialLayoutIssue(anchors);
    const seen=new Map();
    let stream,latest,oldest,prior,group=[],last=null,trail=[];
    return (samples,now)=>{
        for (const row of samples) {
            if (!ids.includes(row.id) || !Number.isFinite(row.t) || row.t>now ||
                now-row.t>=maxAge || !Number.isFinite(row.d) || row.d<.05 || row.d>100) continue;
            const channel=[row.link,row.tag,row.boot].join('/');
            if (channel!==stream) {
                group=[];seen.clear();stream=channel;prior=null;last=null;trail=[];
            }
            const before=seen.get(row.id);
            if (before && (row.t<=before.t ||
                (row.sweepId!=null && row.sweepId===before.sweepId) ||
                (Number.isInteger(row.tagSeq) && Number.isInteger(before.tagSeq) &&
                 ((row.tagSeq-before.tagSeq)|0)<=0))) continue;
            if (group.length && row.t<latest-155) continue;
            if (!group.length || group[0].sweepId!==row.sweepId ||
                group.some(s=>s.id===row.id) || Math.max(latest,row.t)-Math.min(oldest,row.t)>155) {
                group=[];oldest=latest=row.t;
            }
            oldest=Math.min(oldest,row.t);latest=Math.max(latest,row.t);
            seen.set(row.id,row);group.push(row);
            if (group.length!==4 || issue) continue;
            const rows=anchors.map(a=>{
                const v=group.find(s=>s.id===a.id);
                return {...a,m:v.d,seq:v.tagSeq};
            });
            last=updateSpatial(rows,oldest,stream,prior);
            if (last) {
                last.breakBefore=!prior || last.at-prior.at>=maxAge;
                last.distances=rows.map(a=>a.m);
                last.tag=row.tag;last.link=row.link;
                trail=[...trail.slice(-3599),last];
                prior=last;
            }
        }
        const fresh=now-oldest<maxAge;
        const ranges=fresh?group.map(s=>({anchor_id:s.id,m:s.d})):[];
        const position=last && now-last.at<maxAge ? last : null;
        return {position,ranges,trail,holding:!!position&&ranges.length!==4};
    };
}
