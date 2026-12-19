import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1440, height: 900 } });

for (const kind of ['universal', 'freeStorage', 'storage']) {
  test(`clicking the coloured ${kind} zone saves one floor pallet`, async ({ page }) => {
    const floorPlan = { width: 40, depth: 40, centerX: 0, centerZ: 0 };
    const zone = { id: 'zone-a', kind, roomId: 'room_main', floorIndex: 0, minX: -14, maxX: 14, minZ: -14, maxZ: 14 };
    const snapshot = {
      rooms: [{ id: zone.roomId, floors: 1, name: 'Склад', floorPlan }],
      activeRoomId: zone.roomId, activeFloorIndex: 0, floorPlan, floorZones: [zone],
      pallets: [], shelves: [], items: [], boxes: [], sceneObjects: [], nextId: 10, revision: 1,
    };
    const product = { blockedFeatures: [], readonly: false, onboarding: { steps: [], hidden: true, namePromptDone: true } };
    const user = { id: 1, role: 'director', companyId: 1, login: 'demo', permissions: [], product };
    await page.addInitScript(() => {
      localStorage.setItem('warehouse_auth_token', 'placement-test');
      localStorage.setItem('smartspace_cookie_consent', 'rejected');
    });
    await page.route('**/api/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/api/auth/me') return route.fulfill({ json: { user } });
      if (path === '/api/product/status') return route.fulfill({ json: product });
      if (path === '/api/warehouse/state') {
        if (request.method() === 'PUT') {
          Object.assign(snapshot, request.postDataJSON(), { revision: snapshot.revision + 1 });
        }
        return route.fulfill({ json: snapshot });
      }
      return route.fulfill({ json: { ok: true, rows: [], tasks: [], templates: [] } });
    });

    await page.goto('/app');
    const pallet = page.locator('[data-warehouse-tool="pallet"]:visible').first();
    await pallet.click();
    await expect(pallet).toHaveAttribute('aria-pressed', 'true');
    // Exercise Three.js event propagation through the zone overlay to the floor.
    await page.locator('canvas[data-engine^="three.js"]').first().click();
    await expect.poll(() => snapshot.pallets).toEqual([
      expect.objectContaining({ floorZoneId: zone.id, shelfId: null, groundPosition: expect.any(Array) }),
    ]);
  });
}
