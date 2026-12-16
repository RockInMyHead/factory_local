import type { Warehouse2DPlan, WarehouseSnapshot } from '@/store/warehouseStore';
import { solveRanges } from './rangeFit.ts';
import { updateMotion } from '../../../tools/uwb-room/web/motion.mjs';
import { updateSpatial, spatialLayoutIssue } from '../../../shared/uwbSpatial.mjs';

export type TrackingMode = 'xz' | 'xyz';
// Internally x,y are the plan's bottom-left coordinates, z is elevation.
// World coordinates and transport always use Y for elevation.
export type Anchor = {
    id: number;
    x: number;
    y: number;
    z: number;
};
export type Range = {
    anchor_id: number;
    m: number;
    raw_m?: number;
    rx?: number;
    fp?: number;
    q?: number;
    age_ms: number;
    seq?: number;
};
export type Frame = {
    tag_id: number;
    boot?: string;
    role?: string;
    firmware?: string;
    wifi_connected: boolean;
    ranges: Range[];
    connected?: boolean;
    received_at?: number;
};
export type Sample = {
    frame: Frame;
    receivedAt: number;
    recent?: Frame[];
};
export type Position = {
    x: number;
    y: number;
    rms: number;
    approximate: boolean;
    anchors: number;
    excludedAnchor?: number;
    geometryAdjusted?: boolean;
    maxResidual?: number;
    height?: number;
    gdop?: number;
};
export type TrackPoint = Position & {
    at: number;
    breakBefore?: boolean;
};
export type PlanState = Partial<WarehouseSnapshot>;
export type Layout = {
    mode?: TrackingMode;
    anchors: Anchor[];
    tagHeight: number;
    signalSeconds: number;
    stillSeconds: number;
};
export const emptyLayout = (): Layout => ({ anchors: [], tagHeight: 1.2, signalSeconds: 10, stillSeconds: 120 });
export function parseFrame(value: unknown): Frame {
    if (!value || typeof value !== 'object')
        throw Error('Нет данных ESP32');
    const v = value as Record<string, unknown>;
    if (!Number.isInteger(v.tag_id) || (v.tag_id as number) < 0 || !Array.isArray(v.ranges) || typeof v.wifi_connected !== 'boolean')
        throw Error('Нужны tag_id, wifi_connected и массив ranges');
    if (v.ranges.length > 45)
        throw Error('Слишком много измерений');
    const seen = new Set<number>();
    const ranges = v.ranges.map((raw: unknown) => {
        const r = raw as Range;
        if (!r || !Number.isInteger(r.anchor_id) || r.anchor_id < 0 || r.anchor_id > 44 || seen.has(r.anchor_id) || !Number.isFinite(r.m) || r.m <= 0 || !Number.isFinite(r.age_ms) || r.age_ms < 0)
            throw Error('Некорректное расстояние, возраст или повтор ID якоря');
        seen.add(r.anchor_id);
        return { anchor_id: r.anchor_id, m: r.m, age_ms: r.age_ms,
            ...(Number.isInteger(r.seq) && r.seq > 0 && r.seq <= 0xffffffff ? {seq:r.seq} : {}),
            ...(Number.isFinite(r.rx) && r.rx >= -200 && r.rx < 0 ? {rx:r.rx} : {}),
            ...(Number.isFinite(r.fp) && r.fp >= -200 && r.fp < 0 ? {fp:r.fp} : {}),
            ...(Number.isFinite(r.q) && r.q > 0 && r.q <= 10000 ? {q:r.q} : {}),
            ...(Number.isFinite(r.raw_m) && r.raw_m >= .05 && r.raw_m <= 100 ? {raw_m:r.raw_m} : {}) };
    });
    return { tag_id: v.tag_id as number, ranges, wifi_connected: v.wifi_connected, connected: v.connected === false ? false : true,
        ...(typeof v.boot === 'string' && /^[a-f0-9]{8}$/.test(v.boot) ? {boot:v.boot} : {}),
        firmware: typeof v.firmware === 'string' ? v.firmware : undefined, role: typeof v.role === 'string' ? v.role : undefined,
        received_at: typeof v.received_at === 'number' && Number.isFinite(v.received_at) ? v.received_at : undefined };
}
export function freshRanges(sample: Sample | null, now: number, maxAgeMs = 3000) {
    if (!sample || !sample.frame.wifi_connected || sample.frame.connected === false)
        return [];
    // A bridge may return a cached response. Include its receive time, not only the browser fetch time.
    const transportAge = sample.frame.received_at === undefined ? 0 : Math.max(0, sample.receivedAt - sample.frame.received_at * 1000);
    return sample.frame.ranges.filter(r => r.age_ms + transportAge + Math.max(0, now - sample.receivedAt) < maxAgeMs);
}
export function asSpatialAnchor(a:Anchor) {
    return {id:a.id,x:a.x,y:a.z,z:a.y};
}
export function geometryWarning(layout:Layout):string|null {
    if(layout.mode!=='xyz')return null;
    const pending=layout.anchors.filter(a=>a.z===null).map(a=>'№'+a.id);
    if(pending.length)return 'Задайте высоту Y от пола для '+pending.join(', ')+'. Проверьте X и Z по положению антенн.';
    return spatialLayoutIssue(layout.anchors.map(asSpatialAnchor));
}

function benchRows(anchors: Anchor[], ranges: Range[], tagZ: number, mode:TrackingMode) {
    if (mode==='xyz' ? ranges.length<4 : anchors.length!==4 || ranges.length!==4 || !Number.isFinite(tagZ)) return null;
    const ages = ranges.map(r => r.age_ms);
    if (ages.some(ms => !Number.isFinite(ms) || ms < 0 || ms >= 1500) ||
        Math.max(...ages) - Math.min(...ages) > 155) return null;
    if (mode==='xyz') {
        const map=new Map(anchors.map(a=>[a.id,a]));
        if (map.size!==anchors.length || ranges.some(r=>!map.has(r.anchor_id))) return null;
        return ranges.map(r=>({...asSpatialAnchor(map.get(r.anchor_id)!), seq:r.seq, m:r.m,raw_m:r.raw_m}));
    }
    const circles = [];
    for (const a of anchors) {
        const v = ranges.find(r => r.anchor_id === a.id);
        const dz = a.z - tagZ;
        if (!v || !(v.m > 0) || v.m < Math.abs(dz)) return null;
        circles.push({id:a.id, seq:v.seq, x:a.x, y:a.y, dz, m:v.m, raw_m:v.raw_m,
            rx:v.rx, fp:v.fp, q:v.q, r:Math.sqrt(v.m**2 - dz**2)});
    }
    return circles;
}

export type BenchTrack = {
    key:string | null;
    seqs:number[] | null;
    filter:ReturnType<typeof updateMotion>;
    point:TrackPoint;
};

function measurementTime(frame:Frame, receivedAt:number, ranges = frame.ranges) {
    const radioTime = Math.min(receivedAt, Math.round((frame.received_at ?? receivedAt/1000)*1000));
    return radioTime - Math.max(...ranges.map(r=>r.age_ms));
}

// Called once per packet, never from a render timer. A missing/partial sweep
// gives no new point. The UI can display the previous fix with an age label.
export type GeometryHistory = {window?:unknown};
export function stepBench(anchors:Anchor[], tagZ:number, sample:Sample, prior:BenchTrack | null,
    geometry?:GeometryHistory, mode:TrackingMode='xz'):BenchTrack | null {
    const { frame, receivedAt } = sample;
    const stream = frame.tag_id + '/' + (frame.boot ?? 'snapshot');
    const ranges = freshRanges(sample, receivedAt, 1500).sort((a,b)=>a.anchor_id-b.anchor_id);
    const rows = benchRows(anchors, ranges, tagZ,mode);
    if (!rows) return null;
    const at = measurementTime(frame,receivedAt,ranges);
    const seqs = frame.boot ? ranges.map(r=>r.seq) : null;
    if (seqs && (new Set(seqs).size!==ranges.length || seqs.some(s=>!Number.isInteger(s) || s<1 || s>0xffffffff))) return null;
    const same = prior?.filter.stream === stream;
    if (mode==='xyz') {
        // For a changed subset of visible anchors the stream time must still advance.
        if (same && at<=prior.point.at) return null;
        const filter=updateSpatial(rows,at,stream,prior?.filter);
        if (!filter) return null;
        const breakBefore=!same || prior.filter.layout!==filter.layout || at-prior.point.at>=1500;
        return {key:frameKey(frame),seqs,filter,point:{
            at,x:filter.x,y:filter.z,height:filter.y,gdop:filter.gdop,breakBefore,
            anchors:rows.length,rms:filter.rms,maxResidual:filter.maxResidual,approximate:filter.approximate
        }};
    }
    if (same && (at <= prior.point.at || (seqs && prior.seqs &&
        seqs.some((s,i)=>((s-prior.seqs[i])|0)<=0)))) return null;
    const filter = updateMotion(rows,at,stream,prior?.filter,solveRanges,geometry);
    if (!filter) return null;
    const {x,y,rms} = filter;
    const breakBefore = !same || prior.filter.layout !== filter.layout || at-prior.point.at>=1500;
    const excludedAnchor = filter.excludedAnchor;
    return {key:frameKey(frame), seqs, filter, point:{
        at,x,y,rms,breakBefore,anchors:excludedAnchor == null ? 4 : 3,
        approximate:filter.approximate, maxResidual:filter.maxResidual,
        ...(filter.localBias != null ? {geometryAdjusted:true} : {}),
        ...(excludedAnchor == null ? {} : {excludedAnchor})
    }};
}

// Keep the newest live frame (possibly partial) for the UI, but advance the
// filter on each complete sweep since the last GET. Every candidate uses its
// own bridge timestamp and the same client arrival time for expiry checks.
export function stepBenchBatch(anchors:Anchor[], tagZ:number, sample:Sample, prior:BenchTrack | null,
    geometry:GeometryHistory={}, mode:TrackingMode='xz') {
    const {frame,receivedAt,recent} = sample;
    const accepted: {track:BenchTrack; ranges:Range[]}[] = [];
    if (!frame.wifi_connected || frame.connected === false) return accepted;
    const complete=(f:Frame)=>mode==='xyz'?f.ranges.length>=4:f.ranges.length===4;
    if (!frame.boot || !Array.isArray(recent) || !recent.length) {
        const track=stepBench(anchors,tagZ,sample,prior,geometry,mode);
        if (track) accepted.push({track,ranges:freshRanges(sample,receivedAt,1500)});
        return accepted;
    }
    const candidates: Frame[] = [];
    for (const raw of recent.slice(-10)) {
        let f:Frame;
        try { f=parseFrame(raw); } catch { continue; }
        if (f.boot!==frame.boot || f.tag_id!==frame.tag_id || !complete(f) ||
            f.received_at===undefined || (frame.received_at!==undefined && f.received_at>frame.received_at)) continue;
        candidates.push(f);
    }
    // A cached head can contain an updated network delay for the same
    // four sequences. Prefer the receiver's original valid timing, like the recorder.
    const headKey=frameKey(frame);
    if (complete(frame) && !candidates.some(f=>frameKey(f)===headKey &&
        benchRows(anchors,freshRanges({frame:f,receivedAt},receivedAt,1500),tagZ,mode))) candidates.push(frame);
    candidates.sort((a,b)=>measurementTime(a,receivedAt)-measurementTime(b,receivedAt));
    for (const f of candidates) {
        const track=stepBench(anchors,tagZ,{frame:f,receivedAt},prior,geometry,mode);
        if (!track) continue;
        accepted.push({track,ranges:f.ranges});
        prior=track;
    }
    return accepted;
}

export function visibleBench(track:BenchTrack | null, sample:Sample | null, now:number) {
    if (!track || !sample || sample.frame.connected === false || !sample.frame.wifi_connected ||
        track.filter.stream !== sample.frame.tag_id+'/'+(sample.frame.boot ?? 'snapshot') ||
        Math.max(now,sample.receivedAt)-track.point.at >= 1500) return null;
    return track.point;
}

export function locate(anchors: Anchor[], ranges: Range[], tagZ: number, benchSweep = false): Position | null {
    if (benchSweep) {
        const circles = benchRows(anchors,ranges,tagZ,'xz');
        const fit = circles && solveRanges(circles);
        return fit ? {x:fit.x, y:fit.y, rms:fit.rms, anchors:4, approximate:fit.rms > .2} : null;
    }
    const rows = anchors.flatMap(a => { const r = ranges.find(r => r.anchor_id === a.id); return r ? [{ ...a, m: r.m, r2: Math.max(0, r.m ** 2 - (a.z - tagZ) ** 2) }] : []; });
    if (rows.length < 3 || !Number.isFinite(tagZ))
        return null;
    const a = rows[0];
    let xx = 0, xy = 0, yy = 0, xb = 0, yb = 0;
    for (const c of rows.slice(1)) {
        const x = 2 * (c.x - a.x), y = 2 * (c.y - a.y), b = a.r2 - c.r2 + c.x ** 2 + c.y ** 2 - a.x ** 2 - a.y ** 2;
        xx += x * x;
        xy += x * y;
        yy += y * y;
        xb += x * b;
        yb += y * b;
    }
    const det = xx * yy - xy * xy;
    if (det <= 1e-8 * Math.max(1, xx * yy))
        return null;
    const cost = (x: number, y: number) => rows.reduce((s, c) => s + (Math.hypot(x - c.x, y - c.y, tagZ - c.z) - c.m) ** 2, 0);
    const seeds = [[(xb * yy - yb * xy) / det, (yb * xx - xb * xy) / det], [rows.reduce((s, c) => s + c.x, 0) / rows.length, rows.reduce((s, c) => s + c.y, 0) / rows.length]];
    let best: {
        x: number;
        y: number;
        score: number;
    } | null = null;
    for (const seed of seeds) {
        let [x, y] = seed, score = cost(x, y), lambda = .001;
        for (let k = 0; k < 80; k++) {
            let hxx = 0, hxy = 0, hyy = 0, gx = 0, gy = 0;
            for (const c of rows) {
                const dx = x - c.x, dy = y - c.y, d = Math.max(1e-8, Math.hypot(dx, dy, tagZ - c.z)), jx = dx / d, jy = dy / d, e = d - c.m;
                hxx += jx * jx;
                hxy += jx * jy;
                hyy += jy * jy;
                gx += jx * e;
                gy += jy * e;
            }
            const ax = hxx + lambda, ay = hyy + lambda, dd = ax * ay - hxy * hxy;
            if (dd <= 0)
                break;
            const sx = (gx * ay - gy * hxy) / dd, sy = (gy * ax - gx * hxy) / dd, nx = x - sx, ny = y - sy, next = cost(nx, ny);
            if (next <= score) {
                x = nx;
                y = ny;
                score = next;
                lambda = Math.max(1e-8, lambda / 3);
                if (Math.hypot(sx, sy) < 1e-6)
                    break;
            }
            else {
                lambda *= 10;
                if (lambda > 1e12)
                    break;
            }
        }
        if (Number.isFinite(x + y + score) && (!best || score < best.score))
            best = { x, y, score };
    }
    if (!best)
        return null;
    const rms = Math.sqrt(best.score / rows.length);
    const inconsistentHeight = rows.some(r => r.m < Math.abs(r.z - tagZ));
    const inconsistentPair = rows.some((r, i) => rows.slice(i + 1).some(s => Math.hypot(r.x - s.x, r.y - s.y, r.z - s.z) > r.m + s.m + .1));
    return { x: best.x, y: best.y, rms, approximate: rms > 1 || inconsistentHeight || inconsistentPair, anchors: rows.length };
}
export function readLayout(raw: unknown): Layout {
    const v = raw as Layout;
    if (v?.mode!==undefined && v.mode!=='xyz' && v.mode!=='xz') throw Error('Неизвестный режим позиционирования');
    if (!v || !Array.isArray(v.anchors) || v.anchors.length > 45 || !Number.isFinite(v.tagHeight) || v.tagHeight < 0 || v.tagHeight > 100 || !Number.isFinite(v.signalSeconds) || v.signalSeconds < 3 || v.signalSeconds > 3600 || !Number.isFinite(v.stillSeconds) || v.stillSeconds < 10 || v.stillSeconds > 86400)
        throw Error('Неверный формат расстановки');
    const seen = new Set<number>();
    const anchors = v.anchors.map(a => {
        if (!Number.isInteger(a.id) || a.id < 0 || a.id > 44 || seen.has(a.id) || ![a.x, a.y].every(Number.isFinite) ||
            (!Number.isFinite(a.z) && !(v.mode==='xyz' && a.z===null)) || Math.abs(a.x) > 10000 || Math.abs(a.y) > 10000 || a.z < 0 || a.z > 100)
            throw Error('Некорректные координаты или повтор ID');
        seen.add(a.id);
        return { id: a.id, x: a.x, y: a.y, z: a.z };
    });
    return { ...(v.mode==='xyz' ? {mode:'xyz' as const} : {}), anchors, tagHeight: v.tagHeight, signalSeconds: v.signalSeconds, stillSeconds: v.stillSeconds };
}
export function planChoices(state: PlanState) { return Object.entries(state.warehouse2DPlans ?? {}).filter(([, p]) => p && Array.isArray(p.elements)).map(([key, plan]) => ({ key, plan })); }
export function initialPlanKey(state: PlanState) { return planChoices(state).find(p => p.plan.roomId === state.activeRoomId && p.plan.floorIndex === (state.activeFloorIndex ?? 0))?.key ?? ''; }
export function planBounds(plan: Warehouse2DPlan) {
    // Same metres and rotation as the editor; include rotated wall endpoints in the viewport.
    const points = plan.elements.flatMap(e => { const c = Math.cos(e.rotation || 0), s = Math.sin(e.rotation || 0); return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [e.x + x * e.width / 2 * c - y * e.depth / 2 * s, e.z + x * e.width / 2 * s + y * e.depth / 2 * c]); });
    const survey = plan.uwbSurvey;
    const cx = survey?.version === 1 && Number.isFinite(survey.centerX) ? survey.centerX : 0;
    const cz = survey?.version === 1 && Number.isFinite(survey.centerZ) ? survey.centerZ : 0;
    return { minX: Math.min(cx-plan.width / 2, ...points.map(p => p[0])), maxX: Math.max(cx+plan.width / 2, ...points.map(p => p[0])), minZ: Math.min(cz-plan.depth / 2, ...points.map(p => p[1])), maxZ: Math.max(cz+plan.depth / 2, ...points.map(p => p[1])) };
}
// Shared measurements are stored with the plan in drawing coordinates (X, Z).
// The editor uses metres from the lower left and calls vertical height Z.
export function surveyedLayout(plan: Warehouse2DPlan, bounds = planBounds(plan)): Layout | null {
    const survey = plan.uwbSurvey;
    if (survey?.version !== 1 || !Number.isInteger(survey.tagId) ||
        !Array.isArray(survey.anchors) || survey.anchors.length < 3) return null;
    try {
        return readLayout({
            ...emptyLayout(), mode:survey.mode, tagHeight: survey.tagHeight,
            anchors: survey.anchors.map(a => ({
                id: a.id, ...fromDrawing(a.x, a.z, bounds), z: a.height
            }))
        });
    } catch { return null; }
}

export function frameKey(frame: Frame) {
    if (frame.boot && frame.ranges.every(r => Number.isInteger(r.seq)))
        return [frame.tag_id, frame.boot, ...frame.ranges.map(r => r.anchor_id + '/' + r.seq).sort()].join(':');
    return frame.received_at === undefined ? null : String(frame.received_at);
}
export function toDrawing(x: number, y: number, b: ReturnType<typeof planBounds>) { return { x: b.minX + x, z: b.maxZ - y }; }
export function fromDrawing(x: number, z: number, b: ReturnType<typeof planBounds>) { return { x: x - b.minX, y: b.maxZ - z }; }
export function worldAnchors(layout: Layout,bounds:ReturnType<typeof planBounds>) {
    return layout.anchors.map(a=>({id:a.id,...toDrawing(a.x,a.y,bounds),y:a.z}));
}

export function spatialSurvey(plan:Warehouse2DPlan, layout:Layout, tagId:number): Warehouse2DPlan['uwbSurvey'] {
    if (layout.mode!=='xyz' || !Number.isInteger(tagId) || tagId<0 || tagId>255)
        throw Error('Укажите ID метки от 0 до 255.');
    const issue=geometryWarning(layout);
    if (issue) throw Error(issue);
    return {
        version:1,mode:'xyz',tagId,tagHeight:0,centerX:plan.uwbSurvey?.centerX??0,centerZ:plan.uwbSurvey?.centerZ??0,
        anchors:worldAnchors(layout,planBounds(plan)).map(({id,x,y,z})=>({id,x,z,height:y}))
    };
}

// XYZ files use warehouse metres, independent of the SVG's lower-left frame.
export function readWorldLayout(raw:Layout,bounds:ReturnType<typeof planBounds>):Layout {
    if (raw?.mode!=='xyz' || !Array.isArray(raw.anchors)) throw Error('Нужны координаты XYZ.');
    const anchors=raw.anchors.map(a=>{
        if (!a || ![a.x,a.z].every(Number.isFinite) || (!Number.isFinite(a.y)&&a.y!==null) || a.x<bounds.minX || a.x>bounds.maxX ||
            a.z<bounds.minZ || a.z>bounds.maxZ) throw Error('Проверьте координаты XYZ и границы плана.');
        return {id:a.id,...fromDrawing(a.x,a.z,bounds),z:a.y};
    });
    return readLayout({...emptyLayout(),...raw,anchors});
}

export function heatmap(points: TrackPoint[]) {
    const cells = new Map<string, {
        x: number;
        y: number;
        seconds: number;
    }>();
    for (let i = 1; i < points.length; i++) {
        const prev = points[i - 1], dt = (points[i].at - prev.at) / 1000;
        if (points[i].breakBefore || dt <= 0 || dt > 4)
            continue;
        const x = Math.floor(prev.x / .5) * .5, y = Math.floor(prev.y / .5) * .5, key = `${x}:${y}`;
        const cell = cells.get(key) ?? { x, y, seconds: 0 };
        cell.seconds += dt;
        cells.set(key, cell);
    }
    return [...cells.values()];
}
export function trajectorySegments(points: TrackPoint[]) { const groups: TrackPoint[][] = []; for (const p of points) {
    if (!groups.length || p.breakBefore || p.at - groups.at(-1)!.at(-1)!.at > 4000)
        groups.push([]);
    groups.at(-1)!.push(p);
} return groups; }
