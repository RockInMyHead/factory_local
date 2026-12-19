import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Upload, Plus, Radio, Crosshair, Maximize2, Minus, RefreshCw, Play, Square, Trash2, Settings2, MapPinned, Route, Flame, X } from 'lucide-react';
import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import { useAuthStore } from '@/store/authStore';
import { usePlannerCamera } from '@/components/warehouse/usePlannerCamera';
import { emptyLayout, freshRanges, fromDrawing, heatmap, initialPlanKey, locate, parseFrame, planBounds, planChoices, readLayout, toDrawing, trajectorySegments, type Anchor, type Layout, type PlanState, type Sample, type TrackPoint } from '@/lib/uwb/model';
import { snapshotDrawing } from '@/lib/uwb/drawing';
import { spatialLayoutWarning } from '../../shared/uwbSpatial.mjs';
import SpatialView from '@/components/uwb/SpatialView';
import { geometryWarning, worldAnchors, spatialSurvey, readWorldLayout, frameKey, surveyedLayout, stepBenchBatch, visibleBench, type BenchTrack } from '@/lib/uwb/model';
import { PlanSymbol } from '@/components/warehouse/plannerPrimitives';
import { wallPolygon } from '@/components/warehouse/plannerGeometry';
import type { Warehouse2DPlan } from '@/store/warehouseStore';
import './WarehouseMonitoring.css';

const xyzOnly = import.meta.env.VITE_SCLAD_SPATIAL_ONLY === 'true';
const xzOnly = import.meta.env.VITE_SCLAD_PLANAR_ONLY === 'true';
if (xyzOnly && xzOnly) throw Error('Choose a single receiver profile');
const builtinUwb = import.meta.env.VITE_SCLAD_BUILTIN_UWB === 'true';
function nextAnchorId(anchors: Pick<Anchor, 'id'>[]) {
    return Array.from({ length: 45 }, (_, i) => (i + 1) % 45)
        .find(id => !anchors.some(anchor => anchor.id === id));
}

function download(name: string, content: string, type = 'application/json') {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const fmt = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const time = (at: number) => new Date(at).toLocaleTimeString('ru-RU');
const placementCoordinate = (n: number, max: number) => Number(Math.max(0, Math.min(max, n)).toFixed(2));
type LiveRanges = { state: 'waiting' | 'connected' | 'disconnected' | 'unconfigured'; frame: Sample['frame'] | null; recent?: Sample['recent'] };

const localFeed = import.meta.env.VITE_SCLAD_LIVE_RANGES === 'true';
const anchorColors: Record<number, string> = {21:'#1f70bc',22:'#bd5810',23:'#7850bd',24:'#0c7a86'};
const anchorColor = (id: number) => anchorColors[id] ?? '#397fc8';

function useLiveRanges(token: string | null) {
    const [live, setLive] = useState<LiveRanges>({ state: 'waiting', frame: null });

    useEffect(() => {
        setLive({ state: 'waiting', frame: null });
        if (!token) return;
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        let period = 180;
        async function refresh() {
            try {
                const response = await fetch('/api/uwb/ranges', {
                    headers: { Authorization: 'Bearer ' + token },
                    cache: 'no-store',
                    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(1500)]),
                });
                if (!response.ok) throw new Error('UWB API unavailable');
                const result = await response.json() as LiveRanges;
                period = result.frame?.boot ? 110 : 180;
                if (!controller.signal.aborted) setLive(result);
            } catch {
                if (!controller.signal.aborted) setLive(previous => ({ ...previous, state: 'disconnected' }));
            } finally {
                if (!controller.signal.aborted) {
                    timer = setTimeout(refresh, document.hidden ? 1500 : period);
                }
            }
        }
        void refresh();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [token]);

    return live;
}

function AnchorDistances({ live, now, anchors, place, maxAgeMs = 3000 }: {
    live: LiveRanges;
    now: number;
    anchors?: Anchor[];
    maxAgeMs?: number;
    place?: (id: number) => void;
}) {
    const { state, frame } = live;
    const status = { waiting: 'Ждём данные метки', connected: 'На связи', disconnected: 'Связь с меткой потеряна', unconfigured: 'Источник метки не настроен' }[state];
    return <section className="uwb-panel uwb-distances" aria-label="Расстояния до якорей">
        <div className="uwb-panel-heading">
            <h2>Расстояния до якорей</h2>
        </div>
        <div className="uwb-signal" role="status" data-state={state}>
            <Radio size={17}/>{frame && <b>Метка {frame.tag_id}</b>}<span>{status}</span>
        </div>
        {frame?.ranges.length ? <table className="w-full text-left">
            <thead><tr><th scope="col">Якорь</th><th scope="col">Расстояние</th><th scope="col">Свежесть</th></tr></thead>
            <tbody>{frame.ranges.map(range => {
                const age = range.age_ms + Math.max(0, now - (frame.received_at ?? now / 1000) * 1000);
                const stale = state !== 'connected' || age >= maxAgeMs;
                return <tr key={range.anchor_id}><td style={{color:anchorColor(range.anchor_id),fontWeight:700}}>{range.anchor_id}
                    {place && range.anchor_id <= 44 && !anchors?.some(a => a.id === range.anchor_id) &&
                        <button title="Разместить на плане" aria-label={`Разместить якорь ${range.anchor_id}`} onClick={() => place(range.anchor_id)}><Plus size={14}/></button>}
                    </td><td>{fmt(range.m)} м</td>
                    <td className={stale ? 'uwb-stale' : 'uwb-live'}>{stale ? 'Устарел · ' : '● '}{fmt(age / 1000)} с</td></tr>;
            })}</tbody>
        </table> : <p>Нет измерений</p>}
    </section>;
}

export default function WarehouseMonitoring() {
    const token = useAuthStore(s => s.token), user = useAuthStore(s => s.user);
    const [state, setState] = useState<PlanState | null>(null), [planKey, setPlanKey] = useState(''), [error, setError] = useState(''), [loading, setLoading] = useState(true);
    const load = useCallback(async (signal?: AbortSignal) => {
        if (!token) {
            setError('Войдите в аккаунт, чтобы открыть план склада.');
            setLoading(false);
            return;
        }
        setLoading(true);
        setError('');
        try {
            const res = await fetch('/api/warehouse/state', { headers: { Authorization: `Bearer ${token}` }, signal });
            if (!res.ok)
                throw Error('Не удалось получить сохранённый план склада.');
            const next = await res.json() as PlanState;
            setState(next);
            setPlanKey(key => planChoices(next).some(p => p.key === key) ? key : initialPlanKey(next));
        }
        catch (e) {
            if (!signal?.aborted)
                setError(e instanceof Error ? e.message : 'Ошибка загрузки');
        }
        finally {
            if (!signal?.aborted)
                setLoading(false);
        }
    }, [token]);
    useEffect(() => { setState(null); setPlanKey(''); const c = new AbortController(); void load(c.signal); return () => c.abort(); }, [load]);
    const choices = state ? planChoices(state) : [];
    const plan = choices.find(p => p.key === planKey)?.plan;
    const scope = `${user?.companyId ?? 'none'}:${user?.id ?? 'none'}:${plan?.roomId ?? ''}:${plan?.floorIndex ?? 0}`;
    const surveyVersion = plan?.uwbSurvey ? JSON.stringify(plan.uwbSurvey) : '';
    const live = useLiveRanges(localFeed ? token : null);
    return <div className="uwb-page"><WarehouseHeader /><main className="uwb-main">
    <div className="uwb-planbar">
      <label><MapPinned size={19}/><span className="sr-only">Помещение и этаж</span><select value={planKey} onChange={e => setPlanKey(e.target.value)}><option value="">Выберите сохранённый 2D-план</option>{choices.map(({ key, plan: p }) => <option key={key} value={key}>{state?.rooms?.find(r => r.id === p.roomId)?.name ?? p.roomId} · этаж {p.floorIndex + 1}</option>)}</select></label>
      <button className="uwb-button" title="Обновить чертёж" aria-label="Обновить чертёж" onClick={() => void load()} disabled={loading}><RefreshCw size={16}/></button>
      <Link className="uwb-button" to="/app">Открыть чертёж ↗</Link>
    </div>
    {error && <p className="uwb-notice uwb-notice--error" role="alert">{error}</p>}
    {!plan && localFeed && <AnchorDistances live={live} now={Date.now()} />}
    {plan ? <Workspace key={`${scope}:${Object.values(planBounds(plan)).join(':')}:${surveyVersion}`} plan={plan} state={state!} scope={scope} live={live} onSaved={()=>load()}/> : <section className="uwb-empty"><MapPinned size={40}/><h2>{loading ? 'Загружаем чертёж' : 'Выберите 2D-план склада'}</h2><p>Здесь появится сохранённый чертёж: стены, двери, зоны и стеллажи. Если план ещё не создан, нарисуйте и сохраните его в редакторе склада.</p><Link className="uwb-button uwb-button--primary" to="/app">Перейти в редактор</Link></section>}
  </main></div>;
}
function Workspace({ plan, state, scope, live, onSaved }: {
    onSaved: () => Promise<void>;
    live: LiveRanges;
    plan: Warehouse2DPlan;
    state: PlanState;
    scope: string;
}) {
    const key = `openfactory:uwb:v1:${scope}`;
    const bounds = useMemo(() => planBounds(plan), [plan]);
    const survey = useMemo(() => surveyedLayout(plan, bounds), [plan, bounds]);
    const revision = survey ? JSON.stringify(plan.uwbSurvey) : undefined;
    const origin = `${bounds.minX}:${bounds.maxZ}:${bounds.maxX}:${bounds.minZ}`;
    const initial: Layout = xzOnly
        ? (survey && survey.mode!=='xyz' ? survey : emptyLayout())
        : survey && xyzOnly && survey.mode!=='xyz'
            ? {...survey,mode:'xyz',anchors:survey.anchors.map(a=>({...a,z:null}))}
            : survey ?? {...emptyLayout(),mode:'xyz'};
    const [layout, setLayout] = useState<Layout>(() => { try {
        const raw = localStorage.getItem(key);
        if (!raw)
            return initial;
        const saved = JSON.parse(raw);
        return saved.origin === origin && saved.revision === revision && (!xyzOnly || saved.layout?.mode==='xyz')
            && (!xzOnly || saved.layout?.mode!=='xyz')
            ? readLayout(saved.layout) : initial;
    }
    catch {
        return initial;
    } });
    const spatial=layout.mode==='xyz';
    const drawingAxes=!!survey || spatial;
    const needsY=spatial && layout.anchors.some(a=>a.z===null);
    const [showSpace,setShowSpace]=useState(!!spatial && !needsY && layout.anchors.length>=4);
    const issue=useMemo(()=>geometryWarning(layout),[layout]);
    const spaceAnchors=useMemo(()=>worldAnchors(layout,bounds),[layout,bounds]);
    const weak=useMemo(()=>spatial?spatialLayoutWarning(spaceAnchors):null,[spatial,spaceAnchors]);
    const [saving,setSaving]=useState(false);
    const [assignedTag,setAssignedTag]=useState(String(plan.uwbSurvey?.tagId??''));
    const canEdit=useAuthStore(s=>!!s.user && !s.user.product?.readonly &&
        (s.user.role==='director' || !!s.user.permissions?.includes('edit_warehouse')));
    const localEdit = !!survey && JSON.stringify(layout) !== JSON.stringify(survey);
    const [storageError, setStorageError] = useState('');
    useEffect(() => { try {
        localStorage.setItem(key, JSON.stringify({ origin, layout, revision }));
        setStorageError('');
    }
    catch {
        setStorageError('Не удалось сохранить расстановку в браузере. Скачайте её в JSON.');
    } }, [key, layout, origin, revision]);
    const drawing = useMemo(() => snapshotDrawing(state, plan), [state, plan]);
    const width = bounds.maxX - bounds.minX, depth = bounds.maxZ - bounds.minZ;
    const [selected, setSelected] = useState<number | null>(null), [placing, setPlacing] = useState(false), [settings, setSettings] = useState(false);
    const [anchorId, setAnchorId] = useState(() => String(nextAnchorId(layout.anchors) ?? '')), [source, setSource] = useState(builtinUwb ? '' : 'http://127.0.0.1:8788/api/state');
    const authToken = useAuthStore(state => state.token);
    const [running, setRunning] = useState(localFeed), [sample, setSample] = useState<Sample | null>(null), [connectionError, setConnectionError] = useState(''), [notice, setNotice] = useState('');
    const [now, setNow] = useState(Date.now()), [startedAt, setStartedAt] = useState(Date.now()), [points, setPoints] = useState<TrackPoint[]>([]);
    const [layer, setLayer] = useState<'trajectory' | 'heat' | 'both'>('trajectory'), [circles, setCircles] = useState(!!survey || spatial);
    const [events, setEvents] = useState<{
        at: number;
        message: string;
    }[]>([]), [ack, setAck] = useState('');
    const [sound, setSound] = useState(false);
    const audio = useRef<AudioContext | null>(null);
    const tagId = useRef<number | null>(null), lastFrameTime = useRef<string | null>(null);
    const lastRadio = useRef<number | null>(null), motion = useRef<{
        stream?: string;
        at: number;
        moveAt: number;
        ranges: {
            anchor_id: number;
            m: number;
            age_ms: number;
        }[];
    } | null>(null);
    const [moveAt, setMoveAt] = useState<number | null>(null);
    const svgRef = useRef<SVGSVGElement>(null), camera = usePlannerCamera(svgRef, .5);
    const { update: updateCamera, size: cameraSize } = camera;
    const markerUnit = 1 / camera.camera.scale;
    const drag = useRef<{
        kind: 'anchor' | 'pan';
        id?: number;
        cx: number;
        cy: number;
        x: number;
        y: number;
        scale: number;
    } | null>(null);
    const fileLayout = useRef<HTMLInputElement>(null), fileSample = useRef<HTMLInputElement>(null);
    const selectedAnchor = layout.anchors.find(a => a.id === selected);
    const benchSweep = spatial || (localFeed && !!survey && layout.anchors.length === 4 &&
        [21,22,23,24].every(id => layout.anchors.some(a => a.id === id)));
    const lastTrack = useRef<BenchTrack | null>(null);
    const geometry = useRef({});
    const originId = plan?.uwbSurvey?.anchors?.find(a=>Math.abs(a.x)<1e-6 && Math.abs(a.z)<1e-6)?.id;
    const originLabel = originId == null ? 'Начало плана' : 'Начало у №'+originId;
    const [track, setTrack] = useState<BenchTrack | null>(null);
    const ranges = freshRanges(sample, now, benchSweep ? 1500 : 3000);
    const position = issue ? null : benchSweep ? visibleBench(track,sample,now) : locate(layout.anchors, ranges, layout.tagHeight);
    const volume=spatial && showSpace && !placing && layout.anchors.length>0 && !needsY;
    const spacePoint=spatial && position?.height!=null ?
        {...toDrawing(position.x,position.y,bounds),y:position.height,approximate:position.approximate} : null;
    const trail=useMemo(()=>volume ? points.flatMap(p=>p.height==null ? [] :
        [{...toDrawing(p.x,p.y,bounds),y:p.height,breakBefore:p.breakBefore}]) : [],[volume,points,bounds]);
    const held = benchSweep && position && sample && track?.key !== frameKey(sample.frame);
    const placedFresh = ranges.filter(r => layout.anchors.some(a => a.id === r.anchor_id)).length;
    const fit = useCallback(() => { updateCamera({ x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minZ + bounds.maxZ) / 2, scale: Math.max(.5, Math.min((cameraSize.width - 100) / (width + (survey ? .35 : 2)), (cameraSize.height - 90) / (depth + (survey ? .35 : 2)), 220)) }); }, [bounds, width, depth, cameraSize.width, cameraSize.height, updateCamera, survey]);
    useEffect(() => { fit(); }, [fit]);
    useEffect(() => { const id = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(id); }, []);
    useEffect(() => () => { void audio.current?.close(); }, []);
    // Geometry changes invalidate the old route and dwell cells; never blend coordinate frames.
    useEffect(() => {
        setPoints([]); lastFrameTime.current = null; motion.current = null; setMoveAt(null);
        lastRadio.current = null; lastTrack.current = null; setTrack(null);
        geometry.current = {};
    }, [layout, plan.updatedAt, benchSweep]);
    useEffect(() => {
        if (!localFeed || !running) return;
        const { frame, state } = live;
        if (state !== 'connected' || !frame) {
            setSample(null);
            setConnectionError(state === 'waiting' ? '' : 'Нет связи с меткой');
            return;
        }
        if (survey && plan.uwbSurvey?.tagId !== frame.tag_id) {
            setSample(null);
            setConnectionError('Эта метка не привязана к выбранному плану');
            return;
        }
        if (tagId.current !== null && tagId.current !== frame.tag_id) resetSource();
        tagId.current = frame.tag_id;
        setConnectionError('');
        setSample({ frame: { ...frame, ranges: frame.ranges.filter(r => r.m > 0 && r.anchor_id <= 44) },
            receivedAt: Date.now(), recent: live.recent });
    }, [live, running, survey, plan.uwbSurvey]);
    useEffect(() => {
        if (!running || localFeed)
            return;
        let cancelled = false, timer: ReturnType<typeof setTimeout>, controller: AbortController;
        const poll = async () => {
            controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 4000);
            try {
                const endpoint = builtinUwb ? '/api/uwb/frame?device=' + encodeURIComponent(source) : source;
                const headers = builtinUwb && authToken ? { Authorization: 'Bearer ' + authToken } : undefined;
                const res = await fetch(endpoint, { signal: controller.signal, cache: 'no-store', credentials: 'omit', headers });
                if (!res.ok)
                    throw Error(`Источник ответил HTTP ${res.status}`);
                const frame = parseFrame(await res.json());
                if (!cancelled) {
                    if (survey && plan.uwbSurvey?.tagId!==frame.tag_id) {
                        setSample(null);
                        setConnectionError('Эта метка не привязана к выбранному плану');
                        return;
                    }
                    if (tagId.current !== null && tagId.current !== frame.tag_id) {
                        resetSource();
                        setNotice('Источник сменил метку. Предыдущий маршрут очищен.');
                    }
                    tagId.current = frame.tag_id;
                    setSample({ frame, receivedAt: Date.now() });
                    setConnectionError(frame.connected === false || !frame.wifi_connected ? 'Нет связи с ESP32' : '');
                }
            }
            catch (e) {
                if (!cancelled) {
                    setSample(null);
                    setConnectionError(builtinUwb ? 'ESP32 недоступна. Проверьте IP, питание и Wi-Fi.' : 'Источник недоступен. Проверьте локальный мост, Wi-Fi и разрешение браузера на локальную сеть.');
                }
            }
            finally {
                clearTimeout(timeout);
                if (!cancelled)
                    timer = setTimeout(poll, 1000);
            }
        };
        void poll();
        return () => { cancelled = true; controller.abort(); clearTimeout(timer); };
    }, [running, source, authToken, survey, plan.uwbSurvey]);
    useEffect(() => {
        if (!sample) {
            // A transient GET failure hides the marker via visibleBench. Keep
            // the sequence cursor so that reconnecting cannot replay history.
            if (benchSweep && running && lastTrack.current?.seqs) return;
            lastTrack.current = null;
            setTrack(null);
            return;
        }
        const key = frameKey(sample.frame);
        if (key !== null && lastFrameTime.current === key && !(benchSweep && sample.frame.boot && sample.recent?.length))
            return;
        lastFrameTime.current = key;
        const fresh = freshRanges(sample, sample.receivedAt, benchSweep ? 1500 : 3000);
        if (fresh.length) {
            const bridgeAge = sample.frame.received_at === undefined ? 0 : Math.max(0, sample.receivedAt - sample.frame.received_at * 1000);
            lastRadio.current = sample.receivedAt - bridgeAge - Math.min(...fresh.map(r => r.age_ms));
        }
        const updates = benchSweep && !issue ?
            stepBenchBatch(layout.anchors,layout.tagHeight,sample,lastTrack.current,geometry.current,layout.mode) : [];
        const p = benchSweep ? null : locate(layout.anchors, fresh, layout.tagHeight);
        if (!updates.length && !p) {
            // A partial sweep gives no evidence that a stationary tag moved.
            if (benchSweep && motion.current && sample.receivedAt - motion.current.at <= 4000) return;
            motion.current = null;
            setMoveAt(null);
            return;
        }
        const record = (at:number, used:Sample['frame']['ranges'], stream?:string, excludedAnchor?:number) => {
            const prev = motion.current;
            const changed = !prev || stream !== prev.stream || at - prev.at > 4000 ||
                prev.ranges.length !== used.length || used.some(r => {
                    // An isolated range jump alone must not restart the stillness timer.
                    if (r.anchor_id === excludedAnchor) return false;
                    const before = prev.ranges.find(v => v.anchor_id === r.anchor_id);
                    return !before || Math.abs(before.m - r.m) > .35;
                });
            motion.current = { at, stream, moveAt: changed ? at : prev!.moveAt, ranges: changed ? used : prev!.ranges };
        };
        const added: TrackPoint[] = [];
        if (p) {
            record(sample.receivedAt,fresh.filter(r => layout.anchors.some(a => a.id === r.anchor_id)));
            added.push({...p,at:sample.receivedAt});
        }
        for (const {track,ranges} of updates) {
            record(track.point.at,ranges,track.filter.stream,track.point.excludedAnchor);
            lastRadio.current = Math.max(lastRadio.current ?? 0, track.point.at);
            added.push(track.point);
        }
        const last = updates.at(-1)?.track;
        if (last) {lastTrack.current = last; setTrack(last);}
        setMoveAt(motion.current!.moveAt);
        setPoints(all => [...all, ...added].slice(-3600));
    }, [sample, layout, benchSweep, plan.updatedAt, running, issue]);
    const disconnected = running && !!connectionError;
    const signalLost = running && !disconnected && now - (lastRadio.current ?? startedAt) > layout.signalSeconds * 1000;
    const still = running && !!position && !disconnected && moveAt !== null && now - moveAt >= layout.stillSeconds * 1000;
    const alarm = disconnected ? 'Нет связи с источником' : signalLost ? 'Нет свежего радиосигнала' : still ? 'Метка неподвижна' : '';
    const prevAlarm = useRef('');
    useEffect(() => { if (alarm === prevAlarm.current)
        return; const previous = prevAlarm.current; prevAlarm.current = alarm; setAck(''); if (running && (alarm || previous))
        setEvents(all => [{ at: Date.now(), message: alarm || 'Связь / движение восстановлены' }, ...all].slice(0, 30)); }, [alarm, running]);
    useEffect(() => { if (!sound || !alarm || ack === alarm)
        return; const beep = () => { const ctx = audio.current; if (!ctx || ctx.state !== 'running')
        return; const oscillator = ctx.createOscillator(), gain = ctx.createGain(); gain.gain.value = .08; oscillator.frequency.value = 660; oscillator.connect(gain); gain.connect(ctx.destination); oscillator.start(); oscillator.stop(ctx.currentTime + .15); }; beep(); const timer = setInterval(beep, 15000); return () => clearInterval(timer); }, [sound, alarm, ack]);
    const heat = useMemo(() => heatmap(points), [points]), heatMax = Math.max(1, ...heat.map(h => h.seconds));
    const segments = useMemo(() => trajectorySegments(points), [points]);
    function resetSource() { geometry.current = {}; lastTrack.current = null; setTrack(null); lastFrameTime.current = null; tagId.current = null; setSample(null); lastRadio.current = null; motion.current = null; setMoveAt(null); setPoints([]); setStartedAt(Date.now()); setConnectionError(''); setEvents([]); setAck(''); }
    function start() { if (localFeed) { resetSource(); setRunning(true); setNotice(''); return; } try {
        const url = new URL(builtinUwb && !source.includes('://') ? 'http://' + source.trim() : source);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
            throw Error();
        resetSource();
        setRunning(true);
        setNotice('');
    }
    catch {
        setNotice(builtinUwb ? 'Укажите локальный IP ESP32.' : 'Укажите HTTP/HTTPS-адрес источника без логина и пароля в ссылке.');
    } }
    function updateAnchor(id: number, patch: Partial<Anchor>) { setLayout(l => ({ ...l, anchors: l.anchors.map(a => a.id === id ? { ...a, ...patch } : a) })); }
    function addAt(x: number, z: number) {
        const id = Number(anchorId);
        if (!anchorId || !Number.isInteger(id) || id < 0 || id > 44 || layout.anchors.some(a => a.id === id)) {
            setNotice('ID якоря должен быть уникальным числом от 0 до 44.');
            return;
        }
        const p = fromDrawing(x, z, bounds);
        setLayout(l => ({ ...l, anchors: [...l.anchors, { id, x: placementCoordinate(p.x, width), y: placementCoordinate(p.y, depth), z: spatial ? null : 2 }] }));
        setSelected(id);
        setPlacing(false);
        setNotice('Якорь добавлен. Уточните его высоту и координаты.');
        const next = nextAnchorId([...layout.anchors, { id }]);
        if (next !== undefined)
            setAnchorId(String(next));
    }
    const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
        if (e.button !== 0)
            return;
        if (placing) {
            const p = camera.toWorld(e.clientX, e.clientY);
            addAt(p[0], p[1]);
            return;
        }
        const target = (e.target as Element).closest('[data-anchor]');
        const id = target ? Number(target.getAttribute('data-anchor')) : undefined;
        if (id !== undefined)
            setSelected(id);
        drag.current = { kind: id === undefined ? 'pan' : 'anchor', id, cx: e.clientX, cy: e.clientY, x: camera.cameraRef.current.x, y: camera.cameraRef.current.y, scale: camera.cameraRef.current.scale };
        e.currentTarget.setPointerCapture(e.pointerId);
    };
    const onMove = (e: React.PointerEvent<SVGSVGElement>) => { const d = drag.current; if (!d)
        return; if (d.kind === 'anchor') {
        if (Math.hypot(e.clientX-d.cx, e.clientY-d.cy) < 4) return;
        const p = camera.toWorld(e.clientX, e.clientY), local = fromDrawing(p[0], p[1], bounds);
        updateAnchor(d.id!, { x: placementCoordinate(local.x, width), y: placementCoordinate(local.y, depth) });
    }
    else
        camera.update({ x: d.x - (e.clientX - d.cx) / d.scale, y: d.y - (e.clientY - d.cy) / d.scale, scale: d.scale }); };
    const stopDrag = (e: React.PointerEvent<SVGSVGElement>) => { drag.current = null; if (e.currentTarget.hasPointerCapture(e.pointerId))
        e.currentTarget.releasePointerCapture(e.pointerId); };
    async function saveSpatial() {
        if (!canEdit || !authToken || saving || !spatial) return;
        try {
            const id=assignedTag.trim() || String(sample?.frame.tag_id??'');
            const survey=spatialSurvey(plan,layout,id ? Number(id) : NaN);
            setSaving(true);
            const response=await fetch('/api/warehouse/uwb-survey',{
                method:'PUT',headers:{Authorization:`Bearer ${authToken}`,'Content-Type':'application/json'},
                body:JSON.stringify({roomId:plan.roomId,floorIndex:plan.floorIndex,
                    expectedUpdatedAt:plan.updatedAt,expectedSurvey:plan.uwbSurvey??null,survey})
            });
            if (response.status===409) throw Error('План изменился на сервере. Обновите чертёж и проверьте координаты.');
            if (!response.ok) throw Error('Не удалось сохранить координаты на сервере.');
            setNotice('Координаты XYZ сохранены на складе.');
            await onSaved();
        } catch(e) {setNotice(e instanceof Error?e.message:'Не удалось сохранить координаты.');}
        finally {setSaving(false);}
    }
    function changeMode(xyz:boolean) {
        setLayout(l=>({...l,mode:xyz?'xyz':undefined}));
        setShowSpace(xyz && layout.anchors.length>=4);
        setCircles(xyz || !!survey);
        setPlacing(false);
    }
    async function importLayout(file?: File) { if (!file)
        return; try {
        if (file.size > 100000)
            throw Error('Файл слишком большой');
        const raw = JSON.parse(await file.text());
        if (raw.roomId !== plan.roomId || raw.floorIndex !== plan.floorIndex || raw.width !== width || raw.depth !== depth || raw.origin !== origin)
            throw Error('Расстановка относится к другому помещению, этажу или размеру плана');
        if(xzOnly && raw.layout?.mode==='xyz') throw Error('Для этой системы нужен файл X/Z.');
        if(xyzOnly && raw.layout?.mode!=='xyz') throw Error('Для этой системы нужен файл XYZ.');
        const next=raw.layout?.mode==='xyz'?readWorldLayout(raw.layout,bounds):readLayout(raw.layout);
        setLayout(next);
        setShowSpace(next.mode==='xyz');
        setCircles(next.mode==='xyz'||!!survey);
        setPlacing(false);
        setNotice('Расстановка загружена');
    }
    catch (e) {
        setNotice(e instanceof Error ? e.message : 'Не удалось прочитать файл');
    } }
    async function importSample(file?: File) { if (!file)
        return; try {
        if (file.size > 100000)
            throw Error('Файл слишком большой');
        const frame = parseFrame(JSON.parse(await file.text()));
        if (survey && plan.uwbSurvey?.tagId!==frame.tag_id) throw Error('Эта метка не привязана к выбранному плану.');
        setRunning(false);
        resetSource();
        tagId.current = frame.tag_id;
        setSample({ frame, receivedAt: Date.now() });
        setNotice('Открыт один снимок расстояний. Срок действия замеров до ' + (benchSweep ? '1,5 с.' : '3 с.'));
    }
    catch (e) {
        setNotice(e instanceof Error ? e.message : 'Неверный JSON');
    } }
    return <>
    {(notice || storageError) && <div className="uwb-notice" role="status">{storageError || notice}<button onClick={() => { setNotice(''); setStorageError(''); }} aria-label="Закрыть уведомление"><X size={16}/></button></div>}
    <div className={survey ? 'uwb-workspace uwb-survey' : 'uwb-workspace'}>
      <div className="uwb-rail">
      {localFeed && <AnchorDistances live={live} now={now} maxAgeMs={benchSweep ? 1500 : 3000} anchors={layout.anchors} place={id => {
          setAnchorId(String(id));
          setPlacing(true);
          svgRef.current?.scrollIntoView({ block: 'nearest' });
      }}/>}
      <aside className="uwb-panel uwb-devices"><div className="uwb-panel-heading"><h2>Якоря</h2><span>{survey ? 'На плане · '+layout.anchors.length : layout.anchors.length+' / 45'}</span></div>
        {xyzOnly || xzOnly ? <div className="uwb-survey-source"><strong>{xyzOnly ? 'Пространство XYZ' : 'Плоскость X/Z'}</strong></div> : <div className="uwb-mode" role="group" aria-label="Расчёт положения">
          <button type="button" aria-pressed={!spatial} disabled={needsY} onClick={()=>changeMode(false)}>Плоскость X/Z</button>
          <button type="button" aria-pressed={spatial} onClick={()=>changeMode(true)}>Пространство XYZ</button>
        </div>}
        {spatial && <p className="uwb-spatial-help">X и Z — координаты на плане. Y — высота антенны от пола, м.</p>}
        {(issue||weak) && <p className="uwb-geometry-warning" role="status">{issue||weak}</p>}
        {survey && <div className="uwb-survey-source">{localEdit ? <><span>Изменено в браузере</span><button type="button" onClick={() => {setSelected(null); setPlacing(false); setLayout(initial);setShowSpace(initial.mode==='xyz');setAssignedTag(String(plan.uwbSurvey?.tagId??''));}}>Вернуть с сервера</button></> : <span>Расстановка с сервера</span>}</div>}
        <div className="uwb-add"><label><span>ID</span><input title="ID якоря" type="number" min={0} max={44} value={anchorId} onChange={e => setAnchorId(e.target.value)}/></label><button className={`uwb-button ${placing ? '' : 'uwb-button--primary'}`} onClick={() => setPlacing(!placing)}><Plus size={16}/>{placing ? 'Отменить' : 'На план'}</button></div>
        <div className="uwb-anchor-list" aria-label="Расставленные якоря">{!layout.anchors.length ? <p className="uwb-small-empty">Укажите ID и выберите точку на плане.</p> : layout.anchors.map(a => { const r = ranges.find(r => r.anchor_id === a.id), any = sample?.frame.ranges.find(r => r.anchor_id === a.id); return <button className={`uwb-anchor ${selected === a.id ? 'is-selected' : ''}`} key={a.id} onClick={() => setSelected(a.id)}><span className="uwb-anchor-icon" style={{color:anchorColor(a.id)}}><Radio size={18}/></span><span><b>Якорь {a.id}</b><small>{spatial ? `X ${fmt(a.x+bounds.minX)} · Y ${a.z===null?'—':fmt(a.z)} · Z ${fmt(bounds.maxZ-a.y)}` : survey ? `X ${fmt(a.x+bounds.minX)} · Z ${fmt(bounds.maxZ-a.y)} м` : `X ${fmt(a.x)} · Y ${fmt(a.y)} м`}</small></span><span className={r ? 'uwb-live' : 'uwb-muted'}>{r ? `${fmt(r.m)} м` : any ? 'Устарело' : 'Нет данных'}</span></button>; })}</div>
        {selectedAnchor && <section className="uwb-anchor-editor"><div className="uwb-panel-heading"><h3>Якорь {selectedAnchor.id}</h3><button onClick={() => { setLayout(l => ({ ...l, anchors: l.anchors.filter(a => a.id !== selected) })); setSelected(null); }} aria-label={`Удалить якорь ${selectedAnchor.id}`}><Trash2 size={16}/></button></div>
          <div className="uwb-coordinate-fields">{(spatial ? ['x','z','y'] as const : ['x','y','z'] as const).map(axis => {
            const field = axis === 'x' ? 'X' : axis === 'y' ? (drawingAxes ? 'Z' : 'Y') : spatial ? 'Y' : 'Высота';
            const axisStart = !drawingAxes ? 0 : axis === 'x' ? bounds.minX : axis === 'y' ? bounds.maxZ : 0;
            const dir = drawingAxes && axis === 'y' ? -1 : 1;
            const limit = axis === 'x' ? width : axis === 'y' ? depth : 100;
            const end = axisStart + dir * limit;
            return <label key={axis}>{field}, м<input type="number" min={Math.min(axisStart,end)} max={Math.max(axisStart,end)}
              step="0.001" placeholder="—" value={selectedAnchor[axis]===null ? '' : Number((axisStart+dir*selectedAnchor[axis]).toFixed(3))} onChange={e=>{
                if (spatial && axis==='z' && !e.target.value) {updateAnchor(selectedAnchor.id,{z:null});return;}
                const next=(e.target.valueAsNumber-axisStart)*dir;
                if (Number.isFinite(next) && next>=0 && next<=limit) updateAnchor(selectedAnchor.id,{[axis]:next});
              }}/></label>;
          })}</div></section>}
        {selectedAnchor && !spatial && <p className="uwb-caption">{survey ? originLabel+'. X вправо, Z вниз. Высоты отсчитываются от плоскости антенн.' : 'X вправо, Y вверх от нижнего левого угла. Z задаёт высоту.'}</p>}
        {spatial && canEdit && <div className="uwb-save-survey">
          <label>ID метки<input type="number" min="0" max="255" step="1" value={assignedTag}
            placeholder={String(sample?.frame.tag_id??'')} onChange={e=>setAssignedTag(e.target.value)}/></label>
          <button type="button" className="uwb-button uwb-button--primary" disabled={saving||!!issue}
            onClick={()=>void saveSpatial()}>{saving?'Сохранение…':'Сохранить на складе'}</button>
        </div>}
        <div className="uwb-file-actions"><button onClick={() => download('open-factory-anchors.json', JSON.stringify({ version: 1, roomId: plan.roomId, floorIndex: plan.floorIndex, width, depth, origin, layout: spatial ? {...layout,anchors:spaceAnchors} : layout }, null, 2))}><Download size={15}/>Экспорт</button><button onClick={() => fileLayout.current?.click()}><Upload size={15}/>Импорт</button><input ref={fileLayout} type="file" accept=".json,application/json" hidden onChange={e => { void importLayout(e.target.files?.[0]); e.target.value = ''; }}/></div>
      </aside>
      </div>
      <div className="uwb-stage">
      <section className="uwb-map-panel"><div className="uwb-map-top"><div className="uwb-survey-title">
        <h2>{survey ? 'Метка '+(sample?.frame.tag_id ?? plan.uwbSurvey?.tagId) : 'План и устройства'}</h2>
        {drawingAxes && position && (() => {
          const p = toDrawing(position.x, position.y, bounds);
          return <span className="uwb-survey-position" data-held={held || undefined} data-x={p.x} data-y={position.height} data-z={p.z}>
            <span>X <b>{fmt(p.x)}</b> м</span>{position.height!=null && <span>Y <b>{fmt(position.height)}</b> м</span>}<span>Z <b>{fmt(p.z)}</b> м</span>
            <span>{held ? 'Последняя точка · жду замеры' : position.excludedAnchor != null
              ? `По 3 якорям · скачок №${position.excludedAnchor}`
              : spatial && position.approximate ? 'Приблизительная позиция'
              : position.geometryAdjusted ? 'Приблизительно · устойчивое расхождение'
              : `${position.anchors} из ${layout.anchors.length} якорей`}</span>
          </span>;
        })()}
      </div><button className="uwb-button" onClick={() => setSettings(!settings)} aria-expanded={settings}><Settings2 size={16}/>Подключение</button></div>
    {settings && <section className="uwb-settings"><div className="uwb-panel-heading"><div><p className="uwb-eyebrow">ПОДКЛЮЧЕНИЕ</p><h2>Источник расстояний</h2></div><button onClick={() => setSettings(false)} aria-label="Закрыть настройки"><X size={20}/></button></div>{!localFeed && !builtinUwb && <p>Локальный мост получает <code>/api/ranges</code> от ESP32 и отдаёт данные этой странице. Одна ESP32 — одна метка.</p>}<div className="uwb-source-row">{localFeed ? <b>Локальный сервер · ESP32</b> : <label>{builtinUwb ? 'IP-адрес ESP32' : 'Адрес API моста'}<input value={source} disabled={running} onChange={e => setSource(e.target.value)} placeholder={builtinUwb ? "192.168.1.89" : "http://127.0.0.1:8788/api/state"}/></label>}{running ? <button className="uwb-button" onClick={() => { setRunning(false); setSample(null); setConnectionError(''); }}><Square size={16}/>Остановить</button> : <button className="uwb-button uwb-button--primary" onClick={start}><Play size={16}/>Подключить</button>}</div>{connectionError && <p className="uwb-notice uwb-notice--error">{connectionError}</p>}<div className="uwb-setting-fields">{([['tagHeight', 'Высота метки, м', 0, 100], ['signalSeconds', 'Нет сигнала, секунд', 3, 3600], ['stillSeconds', 'Неподвижность, секунд', 10, 86400]] as const).filter(([field])=>!spatial || field!=='tagHeight').map(([field, title, min, max]) => <label key={field}>{title}<input type="number" min={min} max={max} step={field === 'tagHeight' ? '.1' : '1'} value={layout[field]} onChange={e => { const n = e.target.valueAsNumber; if (Number.isFinite(n) && n >= min && n <= max)
        setLayout(l => ({ ...l, [field]: n })); }}/></label>)}</div><div className="uwb-file-actions"><button onClick={() => fileSample.current?.click()}><Upload size={16}/>Проверить JSON расстояний</button><input hidden ref={fileSample} type="file" accept=".json,application/json" onChange={e => { void importSample(e.target.files?.[0]); e.target.value = ''; }}/></div><p className="uwb-caption">{spatial ? 'Высота метки Y вычисляется по дальностям. До сохранения на складе изменения видны только в этом браузере.' : survey ? 'Исходная расстановка загружается с сервера. Изменения здесь сохраняются в этом браузере. Высоты отсчитываются от общей плоскости антенн.' : 'Расстановка сохраняется в этом браузере для выбранного склада, помещения и этажа.'} Маршрут, время пребывания и события хранятся только в текущем сеансе. {!localFeed && !builtinUwb && 'HTTPS-странице может понадобиться разрешение браузера на локальную сеть; если доступ запрещён, используйте JSON для проверки и настройте доверенный HTTPS-мост.'}</p></section>}
        <div className="uwb-map-tabs">
          {spatial && <button aria-pressed={volume} disabled={needsY || !layout.anchors.length}
              onClick={()=>{setShowSpace(true);setPlacing(false);}}>3D · Сферы</button>}
          {([['trajectory', 'Маршрут', Route], ['heat', 'Время пребывания', Flame], ['both', 'Вместе', MapPinned]] as const).map(([value, title, Icon]) => <button key={value} aria-pressed={!volume && layer === value} onClick={() => {setShowSpace(false);setLayer(value);}}><Icon size={15}/>{title}</button>)}<label><input type="checkbox" checked={circles} onChange={e => setCircles(e.target.checked)}/>{volume?'Сферы':spatial?'Сечения на высоте метки':'Радиусы'}</label></div>
        {volume && <>
          <SpatialView anchors={spaceAnchors} ranges={ranges} trail={trail} position={spacePoint} showSpheres={circles}/>
          {!position && !issue && <p className="uwb-space-status">{!running && !sample ? 'Подключите источник в настройках' :
            placedFresh<4 ? `Жду свежие дальности · ${placedFresh} из 4` : 'По этим измерениям надёжную точку XYZ определить не удалось.'}</p>}
        </>}
        <div hidden={volume} className={`uwb-map ${placing ? 'uwb-map--placing' : ''}`}>
          <svg ref={svgRef} viewBox={camera.viewBox} aria-label="2D-чертёж склада с якорями и меткой" role="img" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={stopDrag} onPointerCancel={stopDrag}>
            <defs><pattern id="plan-hatch" width=".18" height=".18" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width=".18" height=".18" fill="#e6ecf3"/><path d="M 0 0 V .18" stroke="#9baabd" strokeWidth=".025"/></pattern><pattern id="uwb-grid" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M 1 0 L 0 0 0 1" fill="none" stroke="#dce5f0" strokeWidth="0.025"/></pattern><clipPath id="uwb-floor-clip"><rect x={bounds.minX} y={bounds.minZ} width={width} height={depth}/></clipPath></defs>
            <rect x={bounds.minX} y={bounds.minZ} width={width} height={depth} fill="white" stroke="#bccadd" strokeWidth=".05"/><rect x={bounds.minX} y={bounds.minZ} width={width} height={depth} fill="url(#uwb-grid)"/>
            <g pointerEvents="none">
              {drawing.zones.map(zone => <g key={zone.id}><title>{zone.name}</title>{zone.parts.map((points, i) => <polygon key={i} points={points.map(p => p.join(',')).join(' ')} fill={zone.color} fillOpacity=".12" stroke={zone.color} strokeOpacity=".4" strokeWidth=".04" strokeDasharray=".2 .15"/>)}</g>)}
              {drawing.objects.map(e => <g key={`${e.kind}:${e.id}`} data-drawing-id={e.id} transform={`translate(${e.x} ${e.z}) rotate(${e.rotation * 180 / Math.PI})`}><title>{e.label}</title><rect x={-e.width / 2} y={-e.depth / 2} width={e.width} height={e.depth} fill={e.color} fillOpacity=".2" stroke={e.color} strokeWidth=".04"/>{e.kind === 'shelf' && <path d={`M ${-e.width / 2} ${-e.depth * .18} H ${e.width / 2} M ${-e.width / 2} ${e.depth * .18} H ${e.width / 2}`} stroke={e.color} strokeWidth=".035"/>}</g>)}
              {plan.elements.filter(e => e.kind === 'wall').map(e => <polygon key={e.id} data-drawing-id={e.id} points={wallPolygon(e, plan.elements.filter(w => w.kind === 'wall')).map(p => p.join(',')).join(' ')} fill="url(#plan-hatch)" stroke="#63758c" strokeWidth=".04"/>)}
              {plan.elements.filter(e => e.kind !== 'wall' && !(survey && e.id === 'uwb_survey_frame')).map(e => <PlanSymbol key={e.id} element={e} unit={1 / camera.camera.scale}/>)}
            </g>
            <g clipPath="url(#uwb-floor-clip)">{layer !== 'trajectory' && heat.map(h => { const p = toDrawing(h.x, h.y + .5, bounds); return <rect key={`${h.x}:${h.y}`} x={p.x} y={p.z} width=".5" height=".5" fill={h.seconds / heatMax > .65 ? '#ed8b47' : '#e9be69'} opacity={.2 + .6 * h.seconds / heatMax}/>; })}{layer !== 'heat' && segments.map((group, i) => <polyline key={i} points={group.map(p => { const d = toDrawing(p.x, p.y, bounds); return `${d.x},${d.z}`; }).join(' ')} fill="none" stroke="#3b7fc4" strokeWidth={3 * markerUnit} strokeLinejoin="round" strokeLinecap="round" opacity=".78"/>)}</g>
            {circles && (!spatial || (position?.height!=null && !held)) && layout.anchors.map(a => { const r = ranges.find(r => r.anchor_id === a.id); if (!r)
        return null; const p = toDrawing(a.x, a.y, bounds); return <circle key={a.id} cx={p.x} cy={p.z} r={Math.sqrt(Math.max(0, r.m * r.m - (a.z - (position?.height ?? layout.tagHeight)) ** 2))} fill="none" stroke={anchorColor(a.id)} strokeWidth={1.6 * markerUnit} strokeDasharray={`${6*markerUnit} ${5*markerUnit}`} opacity=".59" pointerEvents="none"/>; })}
            {layout.anchors.map(a => { const p = toDrawing(a.x, a.y, bounds), r = ranges.find(r => r.anchor_id === a.id); return <g key={a.id} data-anchor={a.id} transform={`translate(${p.x} ${p.z})`} className="uwb-anchor-marker" role="button" tabIndex={0} aria-label={`Выбрать якорь ${a.id}`} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setSelected(a.id);
    } }}><circle r={(selected === a.id ? 17 : 14) * markerUnit} fill={r ? anchorColor(a.id) : '#7b8da6'} stroke="white" strokeWidth={2 * markerUnit}/><text y={4 * markerUnit} textAnchor="middle" fontSize={11 * markerUnit} fill="white" fontWeight="700">{a.id}</text></g>; })}
            {position && (() => { const x = Math.max(0, Math.min(width, position.x)), y = Math.max(0, Math.min(depth, position.y)), p = toDrawing(x, y, bounds); return <g className="uwb-moving-tag" data-tag={sample?.frame.tag_id} style={{transform:`translate(${p.x}px,${p.z}px)`}}><circle r={22 * markerUnit} fill={position.approximate ? '#edaa5528' : '#029b7936'}/><circle r={9 * markerUnit} fill={position.approximate ? '#d68b31' : '#008567'} stroke="white" strokeWidth={2 * markerUnit}/><text y={-28 * markerUnit} textAnchor="middle" fontSize={12 * markerUnit} fontWeight="700" fill="#13445a" stroke="white" strokeWidth={3 * markerUnit} paintOrder="stroke">{position.approximate ? '≈ ' : ''}Метка {sample?.frame.tag_id}</text></g>; })()}
            {!drawingAxes && <g transform={`translate(${bounds.minX} ${bounds.maxZ})`} pointerEvents="none"><path d="M 0 -1 V 0 H 1" stroke="#738ca9" strokeWidth=".04" fill="none"/><text x=".2" y="-.2" fontSize=".3" fill="#738ca9">0,0</text></g>}
            <text x={(bounds.minX + bounds.maxX) / 2} y={bounds.minZ - 16 * markerUnit} textAnchor="middle" fontSize={12 * markerUnit} fill="#677e9b">{fmt(width)} м</text><text x={bounds.minX - 18 * markerUnit} y={(bounds.minZ + bounds.maxZ) / 2} textAnchor="middle" fontSize={12 * markerUnit} fill="#677e9b" transform={`rotate(-90 ${bounds.minX - 18 * markerUnit} ${(bounds.minZ + bounds.maxZ) / 2})`}>{fmt(depth)} м</text>
          </svg>
          <div className="uwb-map-hint">{placing ? `Нажмите на плане в месте установки якоря №${anchorId}` : survey ? 'Рамка зоны измерений' : ''}</div><div className="uwb-zoom"><button onClick={() => camera.zoomAt(1 / 1.2)} aria-label="Уменьшить"><Minus size={17}/></button><button onClick={fit} aria-label="Показать весь план"><Maximize2 size={17}/></button><button onClick={() => camera.zoomAt(1.2)} aria-label="Увеличить"><Plus size={17}/></button></div>
          {!position && <div className="uwb-map-status"><Crosshair size={17}/>{issue || (!running && !sample ? 'Подключите источник в настройках' : benchSweep ? (placedFresh < 4 ? `Жду замеры одного цикла · ${placedFresh} из 4` : 'Замеры не согласуются. Жду следующего цикла') : placedFresh < 3 ? `Для маршрута · ${placedFresh} из 3 якорей на плане со свежим замером` : 'Разместите якоря не на одной прямой')}</div>}
        </div><div className="uwb-map-bottom"><span>{volume ? 'X/Z — пол · Y — высота' : drawingAxes ? originLabel+' · X вправо · Z вниз' : <>● Якорь <span className="uwb-tag-dot">●</span> Метка</>}</span>{drawingAxes && <button className="uwb-clear-trail" disabled={!points.length} onClick={() => setPoints([])}>Очистить след</button>}<span>{volume || layer === 'trajectory' ? `Точек маршрута · ${points.length}` : 'Цвет — время пребывания · ячейка 0,5 × 0,5 м'}</span></div>
      </section>
      <details className="uwb-panel uwb-inspector"><summary>Наблюдение<span className={`uwb-pill ${position ? 'uwb-pill--live' : ''}`}>{position ? (position.approximate ? 'Приблизительная позиция' : 'Позиция рассчитана') : 'Координаты недоступны'}</span>{alarm && <strong>{alarm}</strong>}</summary>
        <dl className="uwb-metrics"><div><dt>{drawingAxes ? 'X / Z' : 'X / Y'}</dt><dd>{position ? `${fmt(drawingAxes ? bounds.minX+position.x : position.x)} / ${fmt(drawingAxes ? bounds.maxZ-position.y : position.y)} м` : '—'}</dd></div><div><dt>Высота метки</dt><dd>{spatial ? position?.height!=null ? fmt(position.height)+' м' : '—' : fmt(layout.tagHeight)+' м'}</dd></div>{spatial && <div><dt>GDOP</dt><dd>{position?.gdop!=null?fmt(position.gdop):'—'}</dd></div>}<div><dt>RMS-невязка</dt><dd>{position ? `${fmt(position.rms)} м` : '—'}</dd></div><div><dt>Последний ответ</dt><dd>{sample ? time(sample.receivedAt) : '—'}</dd></div><div><dt>Прошивка</dt><dd>{sample?.frame.firmware ?? '—'}</dd></div></dl>
        {position && <p className="uwb-caption">{survey && originLabel+'. Координаты в метрах. '}RMS показывает согласованность расстояний.{position.maxResidual != null && ` Наибольшая невязка радиуса ${fmt(position.maxResidual*100)} см.`}</p>}{position && (position.x < 0 || position.x > width || position.y < 0 || position.y > depth) && <p className="uwb-notice">Расчётная позиция вне плана. Маркер показан у края, численные координаты сохранены.</p>}
        <section className="uwb-observation"><p className="uwb-muted">{running ? 'Пока эта страница открыта' : 'Запустите получение данных'}</p>{alarm ? <div className="uwb-alarm" role="alert">{alarm}{ack !== alarm && <button className="uwb-button" onClick={() => setAck(alarm)}>Подтвердить</button>}</div> : <p className="uwb-caption">{running ? 'Активных предупреждений нет' : 'Наблюдение остановлено'}</p>}<label className="uwb-checkbox"><input type="checkbox" checked={sound} onChange={async (e) => { const enabled = e.target.checked; if (enabled) {
        try {
            audio.current ??= new AudioContext();
            await audio.current.resume();
        }
        catch {
            setNotice('Браузер не разрешил звук');
            return;
        }
    } setSound(enabled); }}/>Звук предупреждений</label><p className="uwb-caption">Неподвижность не означает снятие трекера с человека.</p></section>
        <button className="uwb-button" disabled={!points.length} onClick={() => {
          const header = spatial ? 'time,x_m,y_m,z_m,rms_m,approximate' : survey ? 'time,x_m,z_m,rms_m,approximate' : 'time,x_m,y_m,rms_m,approximate';
          const rows = points.map(p => {
            const { x, z } = drawingAxes ? toDrawing(p.x,p.y,bounds) : {x:p.x,z:p.y};
            return [new Date(p.at).toISOString(),x,...(spatial?[p.height]:[]),z,p.rms,p.approximate].join(',');
          });
          download('tracker-route.csv', [header,...rows].join('\n'), 'text/csv;charset=utf-8');
        }}><Download size={15}/>Маршрут CSV</button>
        <details className="uwb-events"><summary>События сеанса · {events.length}</summary>{events.length ? events.map((e, i) => <p key={i}><time>{time(e.at)}</time>{e.message}</p>) : <p>Событий пока нет.</p>}</details>
      </details>
      </div>
    </div>
  </>;
}
