import { test, expect } from '@playwright/test';

const demand = { id: 9, title: 'Насосы по заказу OCR-7', productId: null, productName: '', productArticle: '', customerName: 'Демо-клиент', quantity: 20, uom: 'шт', dueDate: '2026-11-20', priority: 'urgent', status: 'confirmed', sourceType: 'ocr_order', sourceRef: '7', notes: '' };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('warehouse_auth_token', 'workspace-test');
    localStorage.setItem('smartspace_cookie_consent', 'rejected');
  });
  // Entirely mocked: no real account or production database is used.
  await page.route('**/api/**', async route => {
    expect(route.request().method()).toBe('GET');
    const path = new URL(route.request().url()).pathname;
    let body: object = { orders: [], products: [], demands: [], centers: [], exceptions: [], movements: [], receipts: [], runs: [], reservation: null };
    if (path === '/api/auth/me') body = { user: { id: 1, login: 'demo', role: 'director', companyName: 'Демонстрационный цех', companyFeatures: {}, permissions: ['view_production', 'edit_production'] } };
    if (path === '/api/production/orders') body = { orders: Array.from({ length: 12 }, (_, index) => ({ id: index + 1, title: `Партия насосов ${index + 1}`, productName: 'Насос Н-100', status: 'planned', quantity: 20, uom: 'шт', dueDate: '2026-11-20', createdAt: '2026-10-20', materials: [], operations: [], executionTracked: false })) };
    if (path === '/api/production/demands') body = { demands: [demand] };
    if (path === '/api/production/demands/9') body = { demand };
    if (path === '/api/production/customer-orders/7') body = { order: { id: 7, number: 'OCR-7', customerName: 'Демо-клиент', status: 'confirmed', dueDate: '', priority: 'normal', notes: '', lines: [{ id: 1, rawName: 'Насосы', quantity: 20, uom: 'шт', demandId: 9 }] } };
    await route.fulfill({ json: body });
  });
});

test('switching workspaces preserves unsaved product fields and browser history', async ({ page }) => {
  await page.goto('/production');
  const nav = page.getByRole('navigation', { name: 'Разделы производства' });
  await nav.getByRole('button', { name: 'Изделия и маршруты' }).click();
  await page.getByPlaceholder('Например: Насос Н-100').fill('Несохранённое изделие');
  await page.getByRole('button', { name: 'Материалы', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Спецификация материалов' })).toBeVisible();
  await nav.getByRole('button', { name: 'Клиентские заказы', exact: true }).click();
  await page.goBack();
  await page.getByRole('button', { name: 'Карточка', exact: true }).click();
  await expect(page.getByPlaceholder('Например: Насос Н-100')).toHaveValue('Несохранённое изделие');
  await nav.getByRole('button', { name: 'Календарь мощностей' }).click();
  await expect(page.locator('.production-panel:not([hidden])')).toHaveAttribute('aria-label', 'Календарь мощностей');
  await nav.getByRole('button', { name: 'Закупки', exact: true }).click();
  await expect(page.locator('.production-panel:not([hidden])')).toHaveAttribute('aria-label', 'Закупки');
});

test('OCR order links open the customer workspace directly', async ({ page }) => {
  await page.goto('/production?customerOrder=7');
  await expect(page.locator('.production-panel:not([hidden])')).toHaveAttribute('aria-label', 'Клиентские заказы');
  await expect(page.getByLabel('Номер заказа', { exact: true })).toHaveValue('OCR-7');
  await page.getByRole('button', { name: /Потребность #9/ }).click();
  await expect(page.locator('.production-panel:not([hidden])')).toHaveAttribute('aria-label', 'Потребности');
  await expect(page.getByPlaceholder('Например: Заказ клиента на насосы')).toHaveValue(demand.title);
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }, { width: 390, height: 844 }]) {
  test(`working pane scrolls without moving navigation at ${viewport.width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.goto('/production');
    await expect(page.getByRole('heading', { name: 'Ближайшие потребности' })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('overview.png') });
    await page.getByRole('navigation', { name: 'Разделы производства' }).getByRole('button', { name: 'В производстве' }).click();
    await expect(page.getByRole('heading', { name: 'Партия насосов 1', exact: true })).toBeVisible();
    await page.locator('.production-order').nth(0).locator('summary').click();
    await expect(page.locator('.production-order').nth(0).getByRole('button', { name: 'Выпустить', exact: true })).toBeVisible();
    await page.locator('.production-order').nth(1).locator('summary').click();
    await expect(page.locator('.production-order').nth(0)).not.toHaveAttribute('open');
    await expect(page.locator('.production-order').nth(1)).toHaveAttribute('open', '');
    const bounds = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight, viewportWidth: innerWidth, viewportHeight: innerHeight }));
    expect(bounds.width).toBeLessThanOrEqual(bounds.viewportWidth + 1);
    expect(bounds.height).toBeLessThanOrEqual(bounds.viewportHeight + 1);
    await page.locator('.production-workspace__viewport').evaluate(node => { node.scrollTop = 700; });
    await expect(page.getByRole('navigation', { name: 'Разделы производства' })).toBeInViewport();
    await expect(page.getByRole('button', { name: 'Обновить сводку производства' })).toBeInViewport();
    await page.getByRole('navigation', { name: 'Разделы производства' }).getByRole('button', { name: 'Обзор', exact: true }).click();
    await expect(page.locator('.production-workspace__viewport')).toHaveJSProperty('scrollTop', 0);
    for (const section of ['Изделия и маршруты', 'Потребности', 'Клиентские заказы', 'Календарь мощностей', 'Закупки']) {
      await page.getByRole('navigation', { name: 'Разделы производства' }).getByRole('button', { name: section }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width + 1);
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(viewport.height + 1);
      expect(await page.locator('.production-workspace__viewport').evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      if (section === 'Потребности') await page.screenshot({ path: testInfo.outputPath('demands.png') });
    }
  });
}
