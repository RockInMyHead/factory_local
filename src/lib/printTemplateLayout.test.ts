import { expect, it } from 'vitest';
import { buildTemplateTspl, getLabelPreviewPixelRatio, getQrLayout } from './printTemplateLayout';
import { createDefaultPrintTemplate } from './printTemplates';

it('uses the selected media and preserves the raster positions in TSPL', () => {
  const image = {
    width: 4,
    height: 3,
    data: Uint8ClampedArray.from(
      [255, 0, 0, 255, 255, 0, 0, 255, 0, 255, 255, 255].flatMap((pixel) => [pixel, pixel, pixel, 255]),
    ),
  } as ImageData;
  const template = { ...createDefaultPrintTemplate(), paperWidthMm: 85.5, paperHeightMm: 35 };

  expect(buildTemplateTspl(image, template).split('\r\n')).toEqual([
    'SIZE 85.5 mm,35 mm', 'GAP 2 mm,0 mm', 'DIRECTION 1', 'CLS',
    'BAR 1,0,2,2', 'BAR 0,2,1,1', 'PRINT 1', '',
  ]);
});

it('fits the QR and four-module quiet zone into the largest centered square', () => {
  const { side, qrSize, left, top } = getQrLayout(230, 184, 29);
  expect({ side, left, top }).toEqual({ side: 184, left: 23, top: 0 });
  expect((side - qrSize) / 2 / (qrSize / 29)).toBeCloseTo(4);
});

it('draws additional preview pixels for high-density screens and zoom while bounding the bitmap', () => {
  const template = createDefaultPrintTemplate();
  expect(getLabelPreviewPixelRatio(template, 7)).toBe(1);
  expect(getLabelPreviewPixelRatio(template, 32)).toBe(4);
  expect(getLabelPreviewPixelRatio(template, 1000) * 480).toBeCloseTo(4096);
});
