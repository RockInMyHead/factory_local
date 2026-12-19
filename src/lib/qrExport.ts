import { quickPrint,resizeForPrint } from './quickPrint';
import { localWarehouse } from './localWarehouse';
import { printerErrorMessage } from '@/lib/printerErrors';
export { printerErrorMessage } from '@/lib/printerErrors';
import { trackProduct } from '@/lib/product';
import { toast } from 'sonner';
import {
  resolvePrintTemplate,
  type PrintObjectData,
  type PrintTemplate,
} from '@/lib/printTemplates';
import { connectBrowserUsbPrinter, getBrowserUsbPrinterName, isBrowserUsbPrinterSupported, printBrowserUsbQrLabel, sendBrowserUsbRaw } from '@/lib/browserUsbPrinter';
import { getBrowserSerialPrinterName, printSerialQrLabel, printSerialRaw } from '@/lib/browserSerialPrinter';
import {
  LOCAL_PRINTER_NAME_STORAGE_KEY,
  RAW_PRINTER_IP_STORAGE_KEY,
  RAW_PRINTER_PORT_STORAGE_KEY,
  printLocalPrinterImage,
  printRawNetworkTspl,
} from '@/lib/localPrinter';
import { renderPrintTemplate, buildTemplateTspl } from '@/lib/printTemplateLayout';
import { buildTsplLabel } from '@/lib/tsplLabel';

export function downloadQrSvg(container: HTMLDivElement | null, fileBaseName: string) {
  const svg = container?.querySelector('svg');
  if (!svg) {
    toast.error('QR-код не готов к скачиванию');
    return;
  }

  trackProduct("qr_downloaded",{format:"svg"});
  const source = new XMLSerializer().serializeToString(svg);
  const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeQrFileName(fileBaseName)}.svg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function printQrSvg(container: HTMLDivElement | null, title: string, value: string) {
  const svg = container?.querySelector('svg');
  if (!svg) {toast.error('QR-код не готов к печати');return false;}
  const printWindow = window.open('', '_blank', 'width=720,height=500');
  if (!printWindow) {toast.error('Разрешите всплывающие окна для печати');return false;}
  printWindow.document.write(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Этикетка 60×30 мм</title><style>
  @page{size:60mm 30mm;margin:0}*{box-sizing:border-box}html,body{width:60mm;height:30mm;margin:0;padding:0;font-family:Arial,sans-serif}.sheet{display:flex;align-items:center;gap:2mm;width:60mm;height:30mm;padding:2mm}.qr{width:25mm;height:25mm;flex:none}.qr svg{width:25mm;height:25mm}.text{min-width:0;overflow-wrap:anywhere;font-size:7pt;max-height:26mm;overflow:hidden}h1{font-size:9pt;margin:0 0 2mm}
  </style></head><body><div class="sheet"><div class="qr">${new XMLSerializer().serializeToString(svg)}</div><div class="text"><h1>${escapeHtml(title)}</h1>${escapeHtml(value)}</div></div></body></html>`);
  printWindow.document.close();
  printWindow.addEventListener('afterprint',()=>printWindow.close(),{once:true});
  printWindow.focus();printWindow.print();trackProduct('qr_printed',{method:'browser'});return true;
}

export async function printQrSvgDirect(
  container: HTMLDivElement | null,
  title: string,
  value: string,
  token?: string | null,
  printData?: PrintObjectData,
  template?: PrintTemplate,
): Promise<boolean> {
  if(localWarehouse && token && !getBrowserUsbPrinterName() && !getBrowserSerialPrinterName()){
    const source=container?.querySelector('svg');
    if(!source){toast.error('QR-код не готов к печати');return false}
    const layout=printData?(template||resolvePrintTemplate()):undefined;
    try{
      if(await quickPrint({token,count:1,width:layout?.paperWidthMm,height:layout?.paperHeightMm,
        image:async()=>layout && printData ? renderTemplateLabelPng(source,printData,layout)
          :resizeForPrint(await renderQrLabelPng(source,title,value))}))return true;
    }catch(e){toast.error(e instanceof Error?e.message:'Ошибка печати');return false}
  }
  const hasBridgePrinter = !localWarehouse && token && (
    window.localStorage.getItem(RAW_PRINTER_IP_STORAGE_KEY)?.trim() ||
    window.localStorage.getItem(LOCAL_PRINTER_NAME_STORAGE_KEY)?.trim()
  );
  if (hasBridgePrinter) {
    try {
      return await printQrViaBridge(container, title, value, token, printData, template);
    } catch (error) {
      console.error('QR bridge print failed', error);
      toast.error('Не удалось отправить QR на принтер. Проверьте подключение или выберите «Печать через браузер».');
      return false;
    }
  }
  if (getBrowserUsbPrinterName()) return printQrSvgUsb(container, title, value, token, printData, template);
  const svg = container?.querySelector('svg');
  if (getBrowserSerialPrinterName() && svg) {
    if (!printData) return printSerialQrLabel(title, value);
    try {
      return await printSerialRaw(await renderTemplateCommand(svg, printData, template || resolvePrintTemplate()));
    } catch (error) {
      toast.error(printerErrorMessage(error));
      return false;
    }
  }
  if (printData) return printQrTemplateFallback(container, title, value, printData, template);
  return printQrSvg(container, title, value);
}

export async function printQrViaBridge(
  container: HTMLDivElement | null,
  title: string,
  value: string,
  token?: string | null,
  printData?: PrintObjectData,
  template?: PrintTemplate,
): Promise<boolean> {
  const svg = container?.querySelector('svg');
  if (!svg) {
    toast.error('QR-код не готов к печати');
    return false;
  }
  if (!token) {
    toast.error('Нужно войти в систему для прямой печати');
    return false;
  }

  const ip = window.localStorage.getItem(RAW_PRINTER_IP_STORAGE_KEY)?.trim();
  if (ip) {
    const command = printData
      ? await renderTemplateCommand(svg, printData, template || resolvePrintTemplate())
      : undefined;
    return printRawNetworkQr(ip, title, value, command);
  }

  const selectedTemplate = template || resolvePrintTemplate();
  const imageData = printData
    ? await renderTemplateLabelPng(svg, printData, selectedTemplate)
    : await renderQrLabelPng(svg, title, value);
  const localPrinted = await tryLocalQrPrintAgent(title, value, imageData, printData ? selectedTemplate : undefined);
  if (localPrinted) return true;

  throw new Error('Локальный агент печати не отвечает');
}

export async function printQrSvgUsb(
  container: HTMLDivElement | null, title: string, value: string, _token?: string | null,
  printData?: PrintObjectData, template?: PrintTemplate,
): Promise<boolean> {
  const svg = container?.querySelector('svg');
  if (!svg) {toast.error('QR-код не готов к печати');return false;}
  trackProduct('qr_printed',{method:'usb'});
  try {
    if(!isBrowserUsbPrinterSupported())throw new Error('USB_UNSUPPORTED');
    if (!printData) return await printBrowserUsbQrLabel(title, value);
    if (!getBrowserUsbPrinterName()) await connectBrowserUsbPrinter();
    return await sendBrowserUsbRaw(await renderTemplateCommand(svg, printData, template || resolvePrintTemplate()));
  }catch(error){console.error('USB label print failed',error);toast.error(printerErrorMessage(error));return false;}
}

async function printRawNetworkQr(ip: string, title: string, value: string, templateCommand?: string): Promise<boolean> {
  const port = Number(window.localStorage.getItem(RAW_PRINTER_PORT_STORAGE_KEY) || 9100);
  const command = templateCommand ?? buildTsplLabel({
    title: title || 'Open-Factory.ru',
    subtitle: 'QR',
    qrValue: value,
    footer: 'open-factory.ru',
  });
  const result = await printRawNetworkTspl(ip, command, title, Number.isFinite(port) ? port : 9100);
  toast.success(`QR отправлен на сетевой принтер: ${result.printer}`);
  return true;
}

export async function printQrTemplateFallback(
  container: HTMLDivElement | null,
  title: string,
  value: string,
  printData: PrintObjectData,
  template?: PrintTemplate,
) {
  const svg = container?.querySelector('svg');
  if (!svg) return printQrSvg(container, title, value);

  const printWindow = window.open('', '_blank', 'width=720,height=900');
  if (!printWindow) {
    toast.error('Разрешите всплывающие окна для печати');
    return false;
  }
  try {
    const selectedTemplate = template || resolvePrintTemplate();
    const imageData = await renderTemplateLabelPng(svg, printData, selectedTemplate);
    printWindow.document.write(`
      <!doctype html>
      <html lang="ru">
        <head>
          <meta charset="utf-8" />
          <title>Печать QR</title>
          <style>
            @page { size: ${selectedTemplate.paperWidthMm}mm ${selectedTemplate.paperHeightMm}mm; margin: 0; }
            html, body { width: ${selectedTemplate.paperWidthMm}mm; height: ${selectedTemplate.paperHeightMm}mm; margin: 0; padding: 0; overflow: hidden; }
            body { font-family: system-ui, sans-serif; }
            img { display: block; box-sizing: border-box; width: 100%; height: 100%; }
          </style>
        </head>
        <body><img id="label" src="${imageData}" alt="${escapeHtml(title)}" /></body>
      </html>
    `);
    printWindow.document.close();
    printWindow.addEventListener('afterprint', () => printWindow.close(), { once: true });
    const printWhenReady = () => {
      printWindow.focus();
      printWindow.print();
    };
    const image = printWindow.document.getElementById('label') as HTMLImageElement | null;
    if (image?.complete) printWhenReady();
    else if (image) image.onload = printWhenReady;
    else printWhenReady();
    return true;
  } catch {
    printWindow.close();
    toast.error('Не удалось подготовить шаблон этикетки к печати');
    return false;
  }
}

async function tryLocalQrPrintAgent(title: string, value: string, imageData: string, template?: PrintTemplate): Promise<boolean> {
  const printer = window.localStorage.getItem(LOCAL_PRINTER_NAME_STORAGE_KEY)?.trim() || undefined;
  try {
    const data = await printLocalPrinterImage(imageData, title || value, printer, {
      widthMm: template?.paperWidthMm || 60,
      heightMm: template?.paperHeightMm || 30,
    });
    toast.success(`QR отправлен на локальный принтер${data.printer ? `: ${data.printer}` : ''}`);
    return true;
  } catch {
    return false;
  }
}

function safeQrFileName(value: string) {
  const normalized = value.trim().replace(/[^a-zA-Z0-9а-яА-ЯёЁ._-]+/g, '_').replace(/^_+|_+$/g, '');
  return normalized || 'qr-code';
}

async function renderQrLabelPng(svg: SVGSVGElement, title: string, value: string): Promise<string> {
  const scale = 3;
  const width = 600;
  const height = 300;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas недоступен для подготовки печати');

  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#111827';
  ctx.font = '900 24px system-ui, -apple-system, Segoe UI, sans-serif';
  wrapCanvasText(ctx, title || 'QR', 230, 54, 346, 28, 2);

  const source = new XMLSerializer().serializeToString(svg);
  const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    const qrSize = 180;
    const qrX = 22;
    const qrY = 60;
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, qrX - 8, qrY - 8, qrSize + 16, qrSize + 16, 10);
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.drawImage(img, qrX, qrY, qrSize, qrSize);
  } finally {
    URL.revokeObjectURL(url);
  }

  ctx.strokeStyle = '#020617';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(216, 36);
  ctx.lineTo(216, 264);
  ctx.stroke();

  ctx.fillStyle = '#374151';
  ctx.font = '800 20px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  wrapCanvasText(ctx, value || '', 230, 168, 346, 24, 3);

  ctx.fillStyle = '#64748b';
  ctx.font = '800 14px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.fillText('open-factory.ru', 230, 260);

  return canvas.toDataURL('image/png');
}

export async function renderTemplateLabelPng(
  svg: SVGSVGElement,
  data: PrintObjectData,
  template: PrintTemplate,
): Promise<string> {
  return (await renderPrintTemplate(svg, data, template)).toDataURL('image/png');
}

async function renderTemplateCommand(svg: SVGSVGElement, data: PrintObjectData, template: PrintTemplate) {
  const canvas = await renderPrintTemplate(svg, data, template);
  const image = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  return buildTemplateTspl(image, template);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не удалось подготовить QR к печати'));
    img.src = src;
  });
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number,
  align: CanvasTextAlign = 'left',
) {
  const normalized = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) return;
  const lines: string[] = [];
  const sourceLines = normalized.split('\n');
  for (const sourceLine of sourceLines) {
    const words = sourceLine.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      if (lines.length >= maxLines) break;
      continue;
    }
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width <= maxWidth) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = word;
      if (ctx.measureText(line).width > maxWidth) {
        let chunk = '';
        for (const char of word) {
          const nextChunk = `${chunk}${char}`;
          if (ctx.measureText(nextChunk).width <= maxWidth || chunk.length === 0) {
            chunk = nextChunk;
            continue;
          }
          lines.push(chunk);
          chunk = char;
          if (lines.length >= maxLines) break;
        }
        line = chunk;
      }
      if (lines.length >= maxLines) break;
    }
    if (line && lines.length < maxLines) lines.push(line);
    if (lines.length >= maxLines) break;
  }
  const clipped = lines.length > maxLines;
  lines.slice(0, maxLines).forEach((row, index) => {
    const suffix = index === maxLines - 1 && clipped ? '...' : '';
    ctx.textAlign = align;
    ctx.fillText(`${row}${suffix}`, x, y + index * lineHeight);
  });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export async function downloadQrLabel(container: HTMLDivElement | null,title:string,value:string,format:'pdf'|'png'='pdf', printData?: PrintObjectData | null, template?: PrintTemplate) {
  const svg=container?.querySelector('svg');if(!svg){toast.error('QR-код не готов к скачиванию');return;}
  try {
    const selectedTemplate = printData ? template || resolvePrintTemplate() : undefined;
    const data = printData && selectedTemplate
      ? await renderTemplateLabelPng(svg, printData, selectedTemplate)
      : await renderQrLabelPng(svg, title, value);
    let blob:Blob;
    if(format==='png') blob=await (await fetch(data)).blob();
    else {
      const img=await loadImage(data),canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;
      canvas.getContext('2d')!.drawImage(img,0,0);
      const bytes=Uint8Array.from(atob(canvas.toDataURL('image/jpeg',1).split(',')[1]),c=>c.charCodeAt(0));
      const enc=new TextEncoder(),parts:Uint8Array[]=[],offsets=[0];let length=0;
      const add=(s:string|Uint8Array)=>{const b=typeof s==='string'?enc.encode(s):s;parts.push(b);length+=b.length;};
      add('%PDF-1.4\n');
      const obj=(n:number,body:string)=>{offsets[n]=length;add(`${n} 0 obj\n${body}\nendobj\n`);};
      obj(1,'<< /Type /Catalog /Pages 2 0 R >>');obj(2,'<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
      const width = ((selectedTemplate?.paperWidthMm ?? 60) * 72 / 25.4).toFixed(5);
      const height = ((selectedTemplate?.paperHeightMm ?? 30) * 72 / 25.4).toFixed(5);
      obj(3,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
      offsets[4]=length;add(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`);add(bytes);add('\nendstream\nendobj\n');
      const content=`q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`;obj(5,`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
      const xref=length;add('xref\n0 6\n0000000000 65535 f \n');for(let n=1;n<=5;n++)add(`${String(offsets[n]).padStart(10,'0')} 00000 n \n`);add(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
      blob=new Blob(parts as BlobPart[],{type:'application/pdf'});
    }
    const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`${safeQrFileName(title)}.${format}`;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);trackProduct('qr_downloaded',{format});
  }catch(e){console.error(e);toast.error('Не удалось подготовить этикетку. Попробуйте обычную печать');}
}

export async function printQrLabelsBatch(
  labels: ReadonlyArray<{ container: HTMLDivElement; data: PrintObjectData }>,
  token?: string | null,
  template = resolvePrintTemplate(),
) {
  if (!labels.length || labels.some(({ container, data }) => !data.qrValue || !container.querySelector('svg'))) {
    throw new Error('QR-коды коробок ещё не готовы к печати');
  }
  if(!getBrowserUsbPrinterName()&&!getBrowserSerialPrinterName()&&await quickPrint({
    token,count:labels.length,width:template.paperWidthMm,height:template.paperHeightMm,
    image:i=>renderTemplateLabelPng(labels[i].container.querySelector('svg')!,labels[i].data,template)
  }))return;
  const direct = (!localWarehouse && token && (localStorage.getItem(LOCAL_PRINTER_NAME_STORAGE_KEY)?.trim() ||
    localStorage.getItem(RAW_PRINTER_IP_STORAGE_KEY)?.trim())) ||
    getBrowserUsbPrinterName() || getBrowserSerialPrinterName();
  if (direct) {
    for (const [index, { container, data }] of labels.entries()) {
      if (!await printQrSvgDirect(container, data.name, data.qrValue, token, data, template)) {
        throw new Error(`Отправлено ${index} из ${labels.length}. Не удалось отправить «${data.name}».`);
      }
    }
    return;
  }

  const popup = window.open('', '_blank', 'width=720,height=900');
  if (!popup) throw new Error('Разрешите всплывающие окна для печати');
  try {
    const { paperWidthMm: width, paperHeightMm: height } = template;
    popup.document.write(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Этикетки коробок</title>
      <style>@page{size:${width}mm ${height}mm;margin:0}body{margin:0}img{display:block;width:${width}mm;height:${height}mm;break-after:page}img:last-child{break-after:auto}</style>
      </head><body></body></html>`);
    popup.document.close();
    for (const { container, data } of labels) {
      const image = popup.document.createElement('img');
      image.alt = data.name;
      image.src = await renderTemplateLabelPng(container.querySelector('svg')!, data, template);
      popup.document.body.append(image);
      await image.decode();
    }
    popup.addEventListener('afterprint', () => popup.close(), { once: true });
    popup.focus();
    popup.print();
  } catch (error) {
    popup.close();
    throw error;
  }
}
