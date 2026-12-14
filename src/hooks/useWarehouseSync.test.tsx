import { afterEach, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useWarehouseSync, putWarehouseState } from './useWarehouseSync';
import { buildWarehouseSnapshotFromState, useWarehouseStore } from '@/store/warehouseStore';
import { useAuthStore, type AuthUser } from '@/store/authStore';

afterEach(() => { vi.unstubAllGlobals(); useWarehouseStore.getState().resetWarehouse(); });

it('keeps a drag and its pending save when the session token refreshes', async () => {
  useWarehouseStore.getState().resetWarehouse();
  useWarehouseStore.getState().addShelf([0, 0, 0]);
  const snapshot = {...buildWarehouseSnapshotFromState(useWarehouseStore.getState()),productionStockVersion:37};
  const id = snapshot.shelves[0].id;
  const request = vi.fn(async (_url: string, init?: RequestInit) => new Response(
    JSON.stringify(init?.method === 'PUT' ? { ok: true } : snapshot), { status: 200 },
  ));
  vi.stubGlobal('fetch', request);
  useAuthStore.setState({ token: 'old-token', user: { id: 1, companyId: 1 } as AuthUser });
  const hook = renderHook(({ token }) => useWarehouseSync(token), { initialProps: { token: 'old-token' } });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  act(() => {
    useWarehouseStore.getState().setObjectRotationDragging(true);
    useWarehouseStore.getState().setShelfPosition(id, [8, 2]);
    useAuthStore.setState({ token: 'new-token' });
  });
  hook.rerender({ token: 'new-token' });
  act(() => useWarehouseStore.getState().setObjectRotationDragging(false));
  await waitFor(() => expect(request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true), { timeout: 2000 });
  expect(request.mock.calls.filter(([, init]) => !init?.method)).toHaveLength(1);
  const saved = request.mock.calls.find(([, init]) => init?.method === 'PUT')![1]!;
  expect(saved.headers).toMatchObject({ Authorization: 'Bearer new-token' });
  expect(JSON.parse(saved.body as string).productionStockVersion).toBe(37);
  expect(JSON.parse(saved.body as string).shelves[0].position).toEqual([8, 0, 2]);
  expect(useWarehouseStore.getState().shelves[0].position).toEqual([8, 0, 2]);
  hook.unmount();
});

it('retains dirty changes after a failed save, warns before unload and retries successfully', async () => {
  const { useWarehouseSaveStatus } = await import('@/store/warehouseSaveStatus');
  useWarehouseStore.getState().resetWarehouse();
  const snapshot = buildWarehouseSnapshotFromState(useWarehouseStore.getState());
  let fail = true;
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => new Response(JSON.stringify(init?.method === 'PUT' ? {error:'offline'} : snapshot),{status:init?.method==='PUT' && fail?503:200})));
  useAuthStore.setState({token:'retry-token',user:{id:7,companyId:7} as AuthUser});
  const hook=renderHook(()=>useWarehouseSync('retry-token'));
  await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
  act(()=>{useWarehouseStore.getState().addShelf([0,0,0]);});
  await waitFor(()=>expect(useWarehouseSaveStatus.getState().state).toBe('error'),{timeout:2500});
  expect(useWarehouseStore.getState().shelves).toHaveLength(1);
  const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);expect(event.defaultPrevented).toBe(true);
  fail=false;act(()=>useWarehouseSaveStatus.getState().retry?.());
  await waitFor(()=>expect(useWarehouseSaveStatus.getState().state).toBe('saved'));
  expect(useWarehouseSaveStatus.getState().dirty).toBe(false);hook.unmount();
});

it('does not retry a conflicting production snapshot using a fabricated newer version',async()=>{
 const snapshot={...buildWarehouseSnapshotFromState(useWarehouseStore.getState()),productionStockVersion:7};
 const request=vi.fn(async(_url:string,init?:RequestInit)=>new Response(JSON.stringify(init?.method==='PUT'?{error:'Остатки изменились в производстве'}:snapshot),{status:init?.method==='PUT'?409:200}));
 vi.stubGlobal('fetch',request);
 useAuthStore.setState({token:'conflict-token',user:{id:2,companyId:3} as AuthUser});
 const hook=renderHook(()=>useWarehouseSync('conflict-token'));
 await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
 await expect(putWarehouseState('conflict-token')).rejects.toThrow('Остатки изменились');
 const writes=request.mock.calls.filter(([,init])=>init?.method==='PUT');
 expect(writes).toHaveLength(1);expect(JSON.parse(writes[0][1]!.body as string).productionStockVersion).toBe(7);
 hook.unmount();
});
