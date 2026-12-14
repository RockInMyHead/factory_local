import { test, expect } from '@playwright/test';

const documents = Array.from({ length: 20 }, (_, index) => ({ id: index + 1, name: `Заказ на рубашки ${index + 1}.pdf`, mimeType: 'application/pdf', sizeBytes: 21000, ocrStatus: index === 1 ? 'error' : 'done', ocrError: index === 1 ? 'Ошибка распознавания' : '', ocrText: 'Рубашку красную — 2 штуки', uploadedBy: 'demo@example.org', createdAt: '2026-10-20T10:00:00Z', updatedAt: '2026-10-20T10:00:00Z' }));

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('warehouse_auth_token', 'documents-workspace-test');
    localStorage.setItem('smartspace_cookie_consent', 'rejected');
  });
  // All APIs are mocked; layout checks cannot change any real documents or database.
  await page.route('**/api/**', async route => {
    expect(route.request().method()).toBe('GET');
    const path = new URL(route.request().url()).pathname;
    let body: object = { products: [], demands: [] };
    if (path === '/api/auth/me') body = { user: { id: 1, login: 'demo', role: 'director', companyFeatures: {}, permissions: ['view_production', 'edit_production'] } };
    if (path === '/api/documents') body = { documents };
    if (/^\/api\/documents\/\d+$/.test(path)) body = { document: documents.find(document => document.id === Number(path.split('/').pop())) };
    await route.fulfill({ json: body });
  });
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }, { width: 390, height: 844 }]) {
  test(`documents stay within the viewport and preserve tab drafts at ${viewport.width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.goto('/documents');
    await page.getByRole('button', { name: /Заказ на рубашки 1.pdf/ }).click();
    const text = page.getByRole('textbox', { name: 'Распознанный текст' });
    await expect(text).toHaveValue(documents[0].ocrText);
    await text.fill('Новый текст — не сохранён');
    const nav = page.getByRole('navigation', { name: 'Разделы документа' });
    await nav.getByRole('button', { name: 'В производство' }).click();
    await expect(text).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'Создать потребность', exact: true })).toBeInViewport();
    await page.getByPlaceholder('Заказчик из документа').fill('Черновик клиента');
    await nav.getByRole('button', { name: 'Текст OCR' }).click();
    await expect(text).toHaveValue('Новый текст — не сохранён');
    await expect(page.getByRole('button', { name: 'Сохранить OCR' })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath('ocr.png') });
    await nav.getByRole('button', { name: 'В производство' }).click();
    await expect(page.getByPlaceholder('Заказчик из документа')).toHaveValue('Черновик клиента');
    await page.locator('.documents-body').evaluate(node => { node.scrollTop = 900; });
    await expect(page.getByRole('button', { name: 'Создать потребность', exact: true })).toBeInViewport();
    const bounds = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight }));
    expect(bounds.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(bounds.height).toBeLessThanOrEqual(viewport.height + 1);
    expect(await page.locator('.documents-body').evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath('production.png') });
    if (viewport.width < 701) await page.getByRole('button', { name: 'Все документы' }).click();
    await page.getByPlaceholder('Поиск по названию или автору').fill('рубашки 2.pdf');
    await page.getByRole('button', { name: /Заказ на рубашки 2.pdf/ }).click();
    await nav.getByRole('button', { name: 'Текст OCR' }).click();
    await expect(page.getByText('Ошибка распознавания', { exact: true })).toBeVisible();
  });
}
