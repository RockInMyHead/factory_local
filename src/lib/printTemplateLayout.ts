import { getPrintFieldValue, type PrintObjectData, type PrintTemplate } from './printTemplates';

const DOTS_PER_MM = 8;
const MAX_PREVIEW_SIDE_PX = 4096;
const QR_QUIET_ZONE_MODULES = 4;

export function getLabelPreviewPixelRatio(template: PrintTemplate, screenPixelsPerMm: number) {
  const longestSide = Math.round(Math.max(template.paperWidthMm, template.paperHeightMm) * DOTS_PER_MM);
  return Math.min(MAX_PREVIEW_SIDE_PX / longestSide, Math.max(1, Math.ceil(screenPixelsPerMm / DOTS_PER_MM)));
}

export function getQrLayout(width: number, height: number, modules: number) {
  const side = Math.min(width, height);
  const qrSize = modules > 0 ? side * modules / (modules + QR_QUIET_ZONE_MODULES * 2) : side * 0.8;
  return { side, qrSize, left: (width - side) / 2, top: (height - side) / 2 };
}

export async function renderPrintTemplate(svg: SVGSVGElement, data: PrintObjectData, template: PrintTemplate) {
  const canvas = document.createElement('canvas');
  const qr = template.elements.some((element) => element.kind === 'qr')
    ? await preparePrintTemplateQr(svg)
    : null;
  paintPrintTemplate(canvas, data, template, qr);
  return canvas;
}

export async function preparePrintTemplateQr(svg: SVGSVGElement) {
  const modules = Number(svg.getAttribute('viewBox')?.trim().split(/\s+/)[2]);
  return { image: await loadQrImage(svg), modules };
}

export function paintPrintTemplate(
  canvas: HTMLCanvasElement,
  data: PrintObjectData,
  template: PrintTemplate,
  qr: Awaited<ReturnType<typeof preparePrintTemplateQr>> | null,
  pixelRatio = 1,
) {
  const width = Math.ceil(Math.round(template.paperWidthMm * DOTS_PER_MM) * pixelRatio);
  const height = Math.ceil(Math.round(template.paperHeightMm * DOTS_PER_MM) * pixelRatio);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Не удалось подготовить макет этикетки');

  ctx.resetTransform();
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(pixelRatio, pixelRatio);
  ctx.fillStyle = 'black';
  ctx.strokeStyle = 'black';
  ctx.textBaseline = 'top';
  ctx.imageSmoothingEnabled = false;

  for (const element of template.elements) {
    const x = Math.round(element.x * DOTS_PER_MM);
    const y = Math.round(element.y * DOTS_PER_MM);
    const width = Math.round(element.width * DOTS_PER_MM);
    const height = Math.round(element.height * DOTS_PER_MM);

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, width, height);
    ctx.clip();

    if (element.kind === 'rect') {
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 1, y + 1, width - 2, height - 2);
    } else if (element.kind === 'qr' && qr) {
      const { side, qrSize, left, top } = getQrLayout(width, height, qr.modules);
      const inset = (side - qrSize) / 2;
      ctx.fillStyle = 'white';
      ctx.fillRect(x + left, y + top, side, side);
      ctx.drawImage(qr.image, x + left + inset, y + top + inset, qrSize, qrSize);
    } else if (element.kind === 'text' || element.kind === 'field') {
      const text = element.fieldKey && element.kind === 'field'
        ? getPrintFieldValue(data, element.fieldKey)
        : element.text || '';
      const fontSize = element.fontSize * DOTS_PER_MM;
      const lineHeight = fontSize * 1.2;
      ctx.font = `${element.fontWeight} ${fontSize}px Arial, sans-serif`;
      ctx.textAlign = element.align;
      const anchor = element.align === 'center' ? x + width / 2 : element.align === 'right' ? x + width : x;
      wrapText(ctx, text, width, Math.ceil(height / lineHeight)).forEach((line, index) => {
        ctx.fillText(line, anchor, y + index * lineHeight);
      });
    }
    ctx.restore();
  }
}

async function loadQrImage(svg: SVGSVGElement) {
  const markup = new XMLSerializer().serializeToString(svg);
  const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, width: number, maxLines: number) {
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
    let line = '';
    for (const word of paragraph.trim().split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width <= width) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const char of word) {
        if (line && ctx.measureText(line + char).width > width) {
          lines.push(line);
          if (lines.length >= maxLines) return lines;
          line = '';
        }
        line += char;
      }
      if (lines.length >= maxLines) return lines;
    }
    lines.push(line);
    if (lines.length >= maxLines) break;
  }
  return lines;
}

// BAR commands keep the raster compatible with Print Bridge's UTF-8 RAW endpoint.
type RasterBar = { x: number; y: number; width: number; height: number };

export function buildTemplateTspl(image: ImageData, template: PrintTemplate) {
  const commands = [
    `SIZE ${template.paperWidthMm} mm,${template.paperHeightMm} mm`,
    'GAP 2 mm,0 mm', 'DIRECTION 1', 'CLS',
  ];
  let previous = new Map<string, RasterBar>();
  for (let y = 0; y < image.height; y += 1) {
    const current = new Map<string, RasterBar>();
    for (let x = 0; x < image.width;) {
      const start = x;
      while (x < image.width && image.data[(y * image.width + x) * 4] < 128) x += 1;
      if (start === x) {
        x += 1;
        continue;
      }
      const width = x - start;
      const key = `${start},${width}`;
      const bar = previous.get(key);
      current.set(key, bar ? { ...bar, height: bar.height + 1 } : { x: start, y, width, height: 1 });
      previous.delete(key);
    }
    for (const { x, y, width, height } of previous.values()) commands.push(`BAR ${x},${y},${width},${height}`);
    previous = current;
  }
  for (const { x, y, width, height } of previous.values()) commands.push(`BAR ${x},${y},${width},${height}`);
  const command = [...commands, 'PRINT 1', ''].join('\r\n');
  if (command.length > 256 * 1024) throw new Error('Сложный макет. Используйте печать через браузер.');
  return command;
}
