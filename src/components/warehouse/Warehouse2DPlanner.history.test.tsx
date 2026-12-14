import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Warehouse2DPlanner } from './Warehouse2DPlanner';
import { useWarehouseStore } from '@/store/warehouseStore';

describe('2D planner history', () => {
  beforeEach(() => {
    useWarehouseStore.getState().resetWarehouse();
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('PointerEvent', MouseEvent);
    vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 600, width: 1000, height: 600, toJSON() {},
    });
    SVGElement.prototype.setPointerCapture = vi.fn();
    SVGElement.prototype.releasePointerCapture = vi.fn();
    SVGElement.prototype.hasPointerCapture = vi.fn().mockReturnValue(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('undoes and redoes a shelf move with buttons and Ctrl+Z', () => {
    act(() => useWarehouseStore.getState().addShelf([0, 0, 0]));
    const shelfId = useWarehouseStore.getState().shelves[0].id;
    const { container } = render(<Warehouse2DPlanner onOpen3D={() => {}} />);
    const shelf = container.querySelector(`[data-warehouse-id="${shelfId}"]`);
    const canvas = screen.getByTestId('plan-canvas');
    expect(shelf).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Отменить' })).toBeDisabled();

    fireEvent.pointerDown(shelf!, { button: 0, pointerId: 1, clientX: 500, clientY: 300 });
    expect(useWarehouseStore.getState().selectedShelfId).toBe(shelfId);
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 560, clientY: 300 });
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 560, clientY: 300 });

    expect(useWarehouseStore.getState().shelves[0].position[0]).not.toBe(0);
    expect(screen.getByRole('button', { name: 'Отменить' })).not.toBeDisabled();
    fireEvent.keyDown(window, { key: 'я', code: 'KeyZ', ctrlKey: true });
    expect(useWarehouseStore.getState().shelves[0].position[0]).toBe(0);
    expect(screen.getByRole('button', { name: 'Повторить' })).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(useWarehouseStore.getState().shelves[0].position[0]).not.toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Отменить' }));
    expect(useWarehouseStore.getState().shelves[0].position[0]).toBe(0);
    fireEvent.keyDown(canvas, { key: 'Я', code: 'KeyZ', ctrlKey: true, shiftKey: true });
    expect(useWarehouseStore.getState().shelves[0].position[0]).not.toBe(0);
  });

  it('commits the last pointer position even when move and release are batched', () => {
    act(() => useWarehouseStore.getState().addShelf([0, 0, 0]));
    const shelfId = useWarehouseStore.getState().shelves[0].id;
    const { container } = render(<Warehouse2DPlanner onOpen3D={() => {}} />);
    const shelf = container.querySelector(`[data-warehouse-id="${shelfId}"]`)!;
    const canvas = screen.getByTestId('plan-canvas');
    fireEvent.pointerDown(shelf, { button: 0, pointerId: 1, clientX: 500, clientY: 300 });
    act(() => {
      fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 620, clientY: 300 });
      fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 620, clientY: 300 });
    });
    expect(useWarehouseStore.getState().shelves[0].position[0]).not.toBe(0);
  });

  it('deletes a wall created in 3D from the 2D plan and restores it with undo', async () => {
    let wallId: string | null = null;
    act(() => {
      useWarehouseStore.getState().setSelectedSceneObjectKind('wall');
      wallId = useWarehouseStore.getState().addSceneObject([2, 3]);
    });
    expect(wallId).not.toBeNull();
    const planKey = `${useWarehouseStore.getState().activeRoomId}:0`;
    const wallElement = useWarehouseStore.getState().warehouse2DPlans[planKey].elements.find(element => element.kind === 'wall');
    expect(wallElement).toMatchObject({ x: 2, z: 3 });
    const { container } = render(<Warehouse2DPlanner onOpen3D={() => {}} />);
    const wall = container.querySelector(`[data-element-id="${wallElement!.id}"]`);
    expect(wall).not.toBeNull();

    fireEvent.pointerDown(wall!, { button: 0, pointerId: 1, clientX: 500, clientY: 300 });
    fireEvent.pointerUp(screen.getByTestId('plan-canvas'), { pointerId: 1, clientX: 500, clientY: 300 });
    fireEvent.keyDown(window, { key: 'Delete' });
    await waitFor(() => expect(useWarehouseStore.getState().sceneObjects.some(object => object.id === wallId)).toBe(false));
    expect(useWarehouseStore.getState().warehouse2DPlans[planKey].elements.some(element => element.id === wallElement!.id)).toBe(false);
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(useWarehouseStore.getState().sceneObjects.some(object => object.id === wallId)).toBe(true));
  });

  it('lets an older 3D wall use the same endpoint handles as a drawn 2D wall', async () => {
    const roomId = useWarehouseStore.getState().activeRoomId;
    act(() => useWarehouseStore.setState({ sceneObjects: [{
      id: 'legacy-wall', kind: 'wall', name: 'Стена', roomId, floorIndex: 0,
      position: [2, 0, 3], rotation: 0, scale: [1, 1, 1],
      sizeW: 3.4, sizeD: 0.22, sizeH: 2.1,
    }] }));
    const { container } = render(<Warehouse2DPlanner onOpen3D={() => {}} />);
    const wall = await waitFor(() => {
      const element = container.querySelector('[data-element-id="legacy-wall"]');
      expect(element).not.toBeNull();
      return element!;
    });
    fireEvent.pointerDown(wall, { button: 0, pointerId: 1, clientX: 500, clientY: 300 });
    fireEvent.pointerUp(screen.getByTestId('plan-canvas'), { pointerId: 1, clientX: 500, clientY: 300 });
    expect(container.querySelectorAll('[data-handle]')).toHaveLength(2);
  });
});
