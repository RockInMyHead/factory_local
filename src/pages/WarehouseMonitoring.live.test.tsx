import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import WarehouseMonitoring from './WarehouseMonitoring';

vi.hoisted(() => vi.stubEnv('VITE_SCLAD_LIVE_RANGES', 'true'));
vi.mock('@/components/warehouse/WarehouseHeader', () => ({ WarehouseHeader: () => null }));
vi.mock('@/store/authStore', () => ({
    useAuthStore: selector => selector({ token: 'test', user: { id: 8, companyId: 7 } })
}));

const anchors = [[1.868,0],[.718,4.711],[1.821,4.308],[0,0]].map(([x,y],i) => ({
    id: 21+i, x, z: -y, height: 0
}));
const plan = {
    roomId: 'room', floorIndex: 0, width: 20, depth: 20, elements: [], updatedAt: '2026-11-12',
    uwbSurvey: { version: 1, tagId: 15, tagHeight: 0, centerX: 0, centerZ: 0, anchors }
};
const snapshot = {
    warehouse2DPlans: { 'room:0': plan }, rooms: [{ id: 'room', name: 'Основной', floors: 1 }],
    activeRoomId: 'room', activeFloorIndex: 0, shelves: [], floorZones: []
};
function sweep(at: number, seq: number, count = 4) {
    return {
        tag_id: 15, boot: '1234abcd', wifi_connected: true, received_at: (at+100)/1000,
        ranges: anchors.slice(0,count).map((a,i) => ({
            anchor_id: a.id, seq: seq+i, m: Math.hypot(a.x-1,a.z+3), age_ms: 100-22*i
        }))
    };
}
afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it('consumes overlapping signed GETs at 110 ms, holds a partial fix and never replays it on reconnect', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(20000);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    // jsdom versions without AbortSignal.any cannot start the mock request.
    if (!AbortSignal.any) vi.stubGlobal('AbortSignal', {
        any: signals => signals[0], timeout: () => new AbortController().signal
    });
    vi.stubGlobal('ResizeObserver', class { observe(){} disconnect(){} });
    const recent = [sweep(19400,1), sweep(19560,5), sweep(19720,9)];
    let frame = sweep(19880,13,2);
    let online = true, polls = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url === '/api/warehouse/state') return { ok: true, json: async () => snapshot };
        if (url !== '/api/uwb/ranges') throw Error('Unexpected request');
        polls++;
        return { ok: online, json: async () => ({ state: 'connected', frame, recent: [...recent] }) };
    }));
    await act(async () => { render(<MemoryRouter><WarehouseMonitoring /></MemoryRouter>); });
    const marker = () => document.querySelector('.uwb-survey-position');
    const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    expect(screen.getByText('Точек маршрута · 3')).toBeInTheDocument();
    expect(marker()).toHaveAttribute('data-held', 'true');
    await wait(109);
    expect(polls).toBe(1);
    frame = sweep(20000,17);
    recent.push(frame);
    await wait(1);
    expect(polls).toBe(2);
    expect(screen.getByText('Точек маршрута · 4')).toBeInTheDocument();
    expect(marker()).not.toHaveAttribute('data-held');
    online = false;
    await wait(110);
    expect(marker()).toBeNull();
    online = true;
    await wait(110);
    expect(marker()).toBeInTheDocument();
    expect(screen.getByText('Точек маршрута · 4')).toBeInTheDocument();
    frame = sweep(20200,21,2);
    await wait(110);
    expect(marker()).toHaveAttribute('data-held', 'true');
    await wait(1100);
    expect(marker()).toBeNull();
    expect(screen.getByText('Точек маршрута · 4')).toBeInTheDocument();
});
