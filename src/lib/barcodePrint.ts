import {
  LOCAL_PRINTER_NAME_STORAGE_KEY,
  RAW_PRINTER_IP_STORAGE_KEY,
  RAW_PRINTER_PORT_STORAGE_KEY,
  printLocalPrinterImage,
  printRawNetworkTspl,
} from '@/lib/localPrinter';
import { quickPrint, resizeForPrint } from './quickPrint';
import { localWarehouse } from './localWarehouse';
import { useAuthStore } from '@/store/authStore';
import JsBarcode from 'jsbarcode';

export type BarcodeLabel = {
  value: string;
  type?: string;
  productId: string;
  productName: string;
};

export async function printBarcodeLabels(labels: BarcodeLabel[]): Promise<'raw' | 'local' | 'browser'> {
  const normalized = labels.filter((label) => label.value.trim()).slice(0, 100);
  if (!normalized.length) throw new Error('Выберите хотя бы один штрихкод');

  if(localWarehouse){
    if(await quickPrint({token:useAuthStore.getState().token,count:normalized.length,
      image:i=>resizeForPrint(renderBarcodeLabelPng(normalized[i]))}))return 'local';
    openBrowserPrint(normalized);
    return 'browser';
  }
  const rawIp = window.localStorage.getItem(RAW_PRINTER_IP_STORAGE_KEY)?.trim();
  if (rawIp) {
    const port = Number(window.localStorage.getItem(RAW_PRINTER_PORT_STORAGE_KEY) || 9100);
    await printRawNetworkTspl(
      rawIp,
      normalized.map(buildTsplBarcodeLabel).join(''),
      `1С: ${normalized.length} штрихкодов`,
      Number.isFinite(port) ? port : 9100,
    );
    return 'raw';
  }

  const printer = window.localStorage.getItem(LOCAL_PRINTER_NAME_STORAGE_KEY)?.trim() || undefined;
  try {
    for (const label of normalized) {
      await printLocalPrinterImage(
        renderBarcodeLabelPng(label),
        `${label.productId} — ${label.productName}`,
        printer,
        { widthMm: 60, heightMm: 30 },
      );
    }
    return 'local';
  } catch {
    openBrowserPrint(normalized);
    return 'browser';
  }
}

function buildTsplBarcodeLabel(label: BarcodeLabel) {
  const value = escapeTspl(label.value).slice(0, 32);
  const id = escapeTspl(label.productId).slice(0, 28);
  const name = escapeTspl(label.productName).slice(0, 32);
  const moduleWidth = value.length <= 15 ? 2 : 1;
  return [
    'SIZE 60 mm,30 mm', 'GAP 2 mm,0 mm', 'DENSITY 8', 'SPEED 3', 'DIRECTION 1', 'CLS',
    `TEXT 16,16,"2",0,1,1,"${id}"`,
    `TEXT 16,48,"2",0,1,1,"${name}"`,
    `BARCODE 28,92,"128",72,1,0,${moduleWidth},${moduleWidth},"${value}"`,
    `TEXT 28,184,"2",0,1,1,"${value}"`,
    'PRINT 1', '',
  ].join('\r\n');
}

function renderBarcodeLabelPng(label: BarcodeLabel) {
  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 450;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Браузер не поддерживает подготовку этикетки');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#0f172a';
  ctx.font = '900 34px system-ui, sans-serif';
  ctx.fillText(label.productId, 42, 58);
  ctx.font = '700 29px system-ui, sans-serif';
  drawFittedText(ctx, label.productName, 42, 103, 816);
  const barcodeCanvas = document.createElement('canvas');
  JsBarcode(barcodeCanvas, label.value, {
    format: 'CODE128',
    displayValue: false,
    margin: 0,
    width: 3,
    height: 190,
  });
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(barcodeCanvas, 54, 142, 792, 190);
  ctx.font = '800 30px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(label.value, 450, 384);
  ctx.font = '700 18px system-ui, sans-serif';
  ctx.fillStyle = '#64748b';
  ctx.fillText('Данные из 1С · open-factory.ru', 450, 422);
  return canvas.toDataURL('image/png');
}

function openBrowserPrint(labels: BarcodeLabel[]) {
  const content = labels.map((label) => `<div class="label"><img src="${renderBarcodeLabelPng(label)}" alt="${escapeHtml(label.value)}"></div>`).join('');
  const printWindow = window.open('', '_blank', 'width=900,height=700');
  if (!printWindow) throw new Error('Разрешите всплывающие окна для печати');
  printWindow.document.write(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Штрихкоды из 1С</title><style>@page{size:60mm 30mm;margin:0}body{margin:0}.label{width:60mm;height:30mm;break-after:page}.label img{display:block;width:60mm;height:30mm;object-fit:contain}</style></head><body>${content}</body></html>`);
  printWindow.document.close();
  window.setTimeout(() => { printWindow.focus(); printWindow.print(); }, 250);
}

function drawFittedText(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, maxWidth: number) {
  const text = value || 'Товар из 1С';
  if (ctx.measureText(text).width <= maxWidth) return void ctx.fillText(text, x, y);
  let fitted = text;
  while (fitted.length > 4 && ctx.measureText(`${fitted}…`).width > maxWidth) fitted = fitted.slice(0, -1);
  ctx.fillText(`${fitted}…`, x, y);
}

function escapeTspl(value: string) {
  return String(value || '').replace(/"/g, "'").replace(/[\r\n\t]+/g, ' ').trim();
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] || char));
}
