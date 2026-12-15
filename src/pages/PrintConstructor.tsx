import { hasPrintAccount, legacyPrintTemplatesAvailable } from '@/lib/printAccount.js';
import { importBrowserTemplates } from '@/lib/printTemplates';
import { BrandIcon } from '@/components/product/BrandIcon';
import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { usePlannerCamera, type Camera } from '@/components/warehouse/usePlannerCamera';
import QRCode from 'react-qr-code';
import { getLabelPreviewPixelRatio, paintPrintTemplate, preparePrintTemplateQr } from '@/lib/printTemplateLayout';
import {
  Copy,
  FileText,
  Hand,
  Info,
  ChevronDown,
  MousePointer2,
  Minus,
  Plus,
  Save,
  Square,
  Trash2,
  Type,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  MAX_LABEL_WIDTH_MM,
  MAX_LABEL_HEIGHT_MM,
  PRINT_FIELD_LABELS,
  PRINT_FIELD_OPTIONS,
  createDefaultPrintTemplate,
  createTemplateElement,
  loadPrintTemplates,
  normalizePrintTemplate,
  getSelectedPrintTemplateId,
  savePrintTemplates,
  setSelectedPrintTemplateId,
  type PrintTemplate,
  type PrintTemplateElement,
  type PrintTemplateElementKind,
  type PrintTemplateFieldKey,
} from '@/lib/printTemplates';

const SAMPLE_VALUES: Record<PrintTemplateFieldKey, string> = {
  objectType: 'Товар',
  objectId: 'obj_124',
  name: '00-00012345',
  qrValue: 'https://open-factory.ru/public/item/obj_124',
  company: 'Умный склад',
  location: 'Стеллаж 1, ярус 2, слот 3',
  dimensions: '300x400x250 мм',
  quantity: '12 шт.',
  batchNumber: 'П-001',
  weight: '18 кг',
  contentsCount: '4 объекта',
  printedAt: '26.06.2026, 14:30',
};

const KIND_LABELS: Record<PrintTemplateElementKind, string> = {
  field: 'Поле',
  text: 'Текст',
  qr: 'QR',
  rect: 'Рамка',
};

const RESIZE_CORNERS = ['nw', 'ne', 'sw', 'se'] as const;
type ResizeCorner = typeof RESIZE_CORNERS[number];
type CanvasAction = {
  pointerId: number;
  startX: number;
  startY: number;
  camera: Camera;
  undoRecorded?: boolean;
} & (
  { type: 'pan' } |
  { type: 'move'; element: PrintTemplateElement } |
  { type: 'resize'; element: PrintTemplateElement; corner: ResizeCorner; paperWidthMm: number; paperHeightMm: number }
);

const constructorButtonClass =
  'h-10 rounded-lg border-[#c8d7ea] bg-white text-xs font-bold text-[#294472] shadow-none hover:border-[#8db4df] hover:bg-[#edf5ff] hover:text-[#2465af]';
const constructorPrimaryButtonClass =
  'h-11 rounded-lg bg-[#337fc8] px-5 text-xs font-bold text-white shadow-[0_10px_24px_rgba(51,127,200,.2)] hover:bg-[#2465af] hover:text-white';
const constructorDangerButtonClass =
  'h-10 rounded-lg border-rose-200 bg-white text-xs font-bold text-rose-700 shadow-none hover:bg-rose-50 hover:text-rose-800';
const constructorInputClass =
  'h-10 rounded-lg border-[#c8d7ea] bg-white text-[#263e66] shadow-none placeholder:text-slate-400 focus-visible:border-[#337fc8] focus-visible:ring-[#337fc8]';
const constructorSelectClass =
  'h-10 rounded-lg border-[#c8d7ea] bg-white text-[#263e66] shadow-none hover:bg-[#f5f9ff] hover:text-[#263e66] focus:ring-[#337fc8]';

export default function PrintConstructor({ demoMode = false }: { demoMode?: boolean }) {
  const [templates, setTemplates] = useState<PrintTemplate[]>(() => loadPrintTemplates());
  const [activeId, setActiveId] = useState(() => getSelectedPrintTemplateId() || loadPrintTemplates()[0]?.id || createDefaultPrintTemplate().id);
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const clipboard = useRef<{ element: PrintTemplateElement; copies: number } | null>(null);
  const undoHistory = useRef(new Map<string, Array<{ template: PrintTemplate; selectedId: string | null }>>());
  const [panMode, setPanMode] = useState(false);
  const canvasRef = useRef<SVGSVGElement>(null);
  const camera = usePlannerCamera(canvasRef, 0.25);
  const action = useRef<CanvasAction | null>(null);
  const [dragging, setDragging] = useState(false);
  const gridId = useId();
  const fittedTemplate = useRef<string | null>(null);

  const activeTemplate = useMemo(
    () => templates.find((template) => template.id === activeId) || templates[0] || createDefaultPrintTemplate(),
    [activeId, templates],
  );
  const selectedElement = activeTemplate.elements.find((element) => element.id === selectedElementId) || null;
  const unit = 1 / camera.camera.scale;
  const sampleQr = useRef<HTMLDivElement>(null);
  const previewCanvas = useRef<HTMLCanvasElement>(null);
  const previewImage = useRef<SVGImageElement>(null);
  const [previewQr, setPreviewQr] = useState<Awaited<ReturnType<typeof preparePrintTemplateQr>> | null>(null);

  const fit = () => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect?.width || !rect.height) return;
    fittedTemplate.current = activeTemplate.id;
    camera.update({
      x: activeTemplate.paperWidthMm / 2,
      y: activeTemplate.paperHeightMm / 2,
      scale: Math.min(10, (rect.width - 40) / activeTemplate.paperWidthMm, (rect.height - 40) / activeTemplate.paperHeightMm),
    });
  };

  useEffect(() => {
    if (fittedTemplate.current === activeTemplate.id) return;
    fit();
  });

  useEffect(() => {
    const svg = sampleQr.current?.querySelector('svg');
    if (!svg) return;
    let obsolete = false;
    void preparePrintTemplateQr(svg).then((qr) => {
      if (!obsolete) setPreviewQr(qr);
    }, () => {});
    return () => { obsolete = true; };
  }, []);

  const previewPixelRatio = getLabelPreviewPixelRatio(activeTemplate, camera.camera.scale * window.devicePixelRatio);
  useLayoutEffect(() => {
    const canvas = previewCanvas.current;
    const image = previewImage.current;
    if (!canvas || !image) return;
    paintPrintTemplate(canvas, SAMPLE_VALUES, activeTemplate, previewQr, previewPixelRatio);
    image.setAttribute('href', canvas.toDataURL('image/png'));
  }, [activeTemplate, previewQr, previewPixelRatio]);

  useEffect(() => {
    if (!dragging) savePrintTemplates(templates);
    if (!templates.some((template) => template.id === activeId)) {
      setActiveId(templates[0]?.id || '');
    }
  }, [activeId, dragging, templates]);

  const updateActiveTemplate = (patch: Partial<PrintTemplate>) => {
    const next = normalizePrintTemplate({ ...activeTemplate, ...patch });
    if (!next) return;

    const gesture = action.current;
    if (!gesture?.undoRecorded) {
      if (JSON.stringify(next) === JSON.stringify(activeTemplate)) return;
      const history = undoHistory.current.get(activeTemplate.id) ?? [];
      history.push({ template: activeTemplate, selectedId: selectedElementId });
      if (history.length > 50) history.shift();
      undoHistory.current.set(activeTemplate.id, history);
      if (gesture) gesture.undoRecorded = true;
    }
    setTemplates((current) => current.map((template) => template.id === next.id ? next : template));
  };

  const removeSelectedElement = () => {
    if (!selectedElement) return;
    updateActiveTemplate({ elements: activeTemplate.elements.filter((element) => element.id !== selectedElement.id) });
    setSelectedElementId(null);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey || action.current) return;
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, select, [contenteditable], [role="combobox"], [role="menu"], [role="listbox"]')) return;
      const key = event.key.toLowerCase();
      if (event.ctrlKey || event.metaKey) {
        if ((key === 'c' || event.code === 'KeyC') && selectedElement && !window.getSelection()?.toString()) {
          event.preventDefault();
          clipboard.current = { element: selectedElement, copies: 0 };
        } else if ((key === 'v' || event.code === 'KeyV') && clipboard.current) {
          event.preventDefault();
          const { element } = clipboard.current;
          const offset = ++clipboard.current.copies * 2;
          const width = Math.min(element.width, activeTemplate.paperWidthMm);
          const height = Math.min(element.height, activeTemplate.paperHeightMm);
          const maxX = activeTemplate.paperWidthMm - width;
          const maxY = activeTemplate.paperHeightMm - height;
          const x = clamp(element.x + (element.x + offset <= maxX ? offset : -offset), 0, maxX);
          const y = clamp(element.y + (element.y + offset <= maxY ? offset : -offset), 0, maxY);
          const copy = { ...element, id: createTemplateElement(element.kind).id, width, height, x, y };
          updateActiveTemplate({ elements: [...activeTemplate.elements, copy] });
          setSelectedElementId(copy.id);
        } else if (key === 'z' || event.code === 'KeyZ') {
          const previous = undoHistory.current.get(activeTemplate.id)?.pop();
          if (!previous) return;
          event.preventDefault();
          setTemplates((current) => current.map((template) => template.id === previous.template.id ? previous.template : template));
          setSelectedElementId(previous.selectedId);
        }
      } else if ((key === 'delete' || key === 'backspace') && selectedElement) {
        event.preventDefault();
        removeSelectedElement();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const updateElement = (id: string, patch: Partial<PrintTemplateElement>) => {
    updateActiveTemplate({
      elements: activeTemplate.elements.map((element) => {
        if (element.id !== id) return element;
        const next = { ...element, ...patch };
        const width = clamp(next.width, 1, activeTemplate.paperWidthMm);
        const height = clamp(next.height, 1, activeTemplate.paperHeightMm);
        return {
          ...next,
          width,
          height,
          x: clamp(next.x, 0, activeTemplate.paperWidthMm - width),
          y: clamp(next.y, 0, activeTemplate.paperHeightMm - height),
        };
      }),
    });
  };

  const updateTextElement = (element: PrintTemplateElement, patch: Partial<PrintTemplateElement>) => {
    const next = { ...element, ...patch };
    const autoHeight = estimateTextHeightMm(next.text || '', next.width, next.fontSize);
    updateElement(element.id, {
      ...patch,
      height: autoHeight,
    });
  };

  const updateSelectedElementWidth = (value: number) => {
    if (!selectedElement) return;
    const width = clamp(value, 1, activeTemplate.paperWidthMm);
    if (selectedElement.kind === 'text') {
      updateTextElement(selectedElement, { width });
      return;
    }
    updateElement(selectedElement.id, { width });
  };

  const updateSelectedTextFontSize = (value: number) => {
    if (!selectedElement) return;
    const fontSize = clamp(value, 1.8, 20);
    if (selectedElement.kind === 'text') {
      updateTextElement(selectedElement, { fontSize });
      return;
    }
    updateElement(selectedElement.id, { fontSize });
  };

  const addElement = (kind: PrintTemplateElementKind, fieldKey?: PrintTemplateFieldKey) => {
    const element = createTemplateElement(kind, {
      x: 4,
      y: 4 + activeTemplate.elements.length * 2,
      fieldKey,
      text: kind === 'text' ? 'Новый текст' : '',
    });
    updateActiveTemplate({ elements: [...activeTemplate.elements, element] });
    setSelectedElementId(element.id);
  };

  const duplicateTemplate = () => {
    const clone = {
      ...activeTemplate,
      id: `template_${Date.now()}`,
      name: `${activeTemplate.name} копия`,
      elements: activeTemplate.elements.map((element) => ({ ...element, id: `el_${Date.now()}_${Math.random().toString(36).slice(2, 7)}` })),
    };
    setTemplates((current) => [...current, clone]);
    setActiveId(clone.id);
    setSelectedElementId(null);
  };

  const createTemplate = () => {
    const template = {
      ...createDefaultPrintTemplate(),
      id: `template_${Date.now()}`,
      name: 'Новый шаблон',
    };
    setTemplates((current) => [...current, template]);
    setActiveId(template.id);
    setSelectedElementId(null);
  };

  const removeTemplate = () => {
    if (templates.length <= 1) {
      toast.error('Должен остаться хотя бы один шаблон');
      return;
    }
    setTemplates((current) => current.filter((template) => template.id !== activeTemplate.id));
    setSelectedElementId(null);
  };

  const saveAndUse = async () => {
    if (await savePrintTemplates(templates, activeTemplate.id) === false) return;
    if (!hasPrintAccount()) setSelectedPrintTemplateId(activeTemplate.id);
    toast.success(`Шаблон выбран для печати: ${activeTemplate.name}`);
  };

  const startCanvasAction = (event: PointerEvent, element?: PrintTemplateElement, corner?: ResizeCorner) => {
    const canvas = canvasRef.current;
    if (!canvas || action.current || (event.button !== 0 && event.button !== 1)) return;
    event.stopPropagation();
    if (event.button === 1) event.preventDefault();
    const origin = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      camera: camera.cameraRef.current,
    };
    if (panMode || event.button === 1 || !element) {
      action.current = { ...origin, type: 'pan' };
    } else {
      setSelectedElementId(element.id);
      action.current = corner
        ? { ...origin, type: 'resize', element, corner, paperWidthMm: activeTemplate.paperWidthMm, paperHeightMm: activeTemplate.paperHeightMm }
        : { ...origin, type: 'move', element };
    }
    canvas.setPointerCapture(event.pointerId);
    setDragging(true);
  };

  const moveCanvasAction = (event: PointerEvent<SVGSVGElement>) => {
    const current = action.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const dx = (event.clientX - current.startX) / current.camera.scale;
    const dy = (event.clientY - current.startY) / current.camera.scale;
    if (current.type === 'pan') {
      camera.update({ ...current.camera, x: current.camera.x - dx, y: current.camera.y - dy });
      return;
    }
    const { element } = current;
    if (current.type === 'move') {
      updateElement(element.id, { x: element.x + dx, y: element.y + dy });
      return;
    }

    const west = current.corner.endsWith('w');
    const north = current.corner.startsWith('n');
    const right = element.x + element.width;
    const bottom = element.y + element.height;
    const x = west ? clamp(element.x + roundMm(dx), 0, right - 1) : element.x;
    const y = north ? clamp(element.y + roundMm(dy), 0, bottom - 1) : element.y;
    const width = west ? right - x : clamp(element.width + roundMm(dx), 1, MAX_LABEL_WIDTH_MM - x);
    const height = north ? bottom - y : clamp(element.height + roundMm(dy), 1, MAX_LABEL_HEIGHT_MM - y);
    const isText = element.kind === 'text' || element.kind === 'field';
    const fontSize = isText
      ? clamp(roundMm(element.fontSize * Math.sqrt((width * height) / (element.width * element.height))), 1.8, 20)
      : element.fontSize;
    updateActiveTemplate({
      paperWidthMm: Math.max(current.paperWidthMm, x + width),
      paperHeightMm: Math.max(current.paperHeightMm, y + height),
      elements: activeTemplate.elements.map((item) => item.id === element.id ? { ...item, x, y, width, height, fontSize } : item),
    });
  };

  const finishCanvasAction = (event: PointerEvent<SVGSVGElement>) => {
    if (action.current?.pointerId !== event.pointerId) return;
    action.current = null;
    setDragging(false);
  };

  return (
    <main className="min-h-screen bg-[#e7effa] text-[#263e66]">
      {!demoMode && <WarehouseHeader />}
      <div className="mx-auto max-w-[1480px] px-4 py-5 sm:px-7 sm:py-7">
        <div className="grid items-start gap-4 lg:grid-cols-[18rem_minmax(0,1fr)_20rem] xl:gap-5">
        <section className="order-2 flex flex-col gap-4 lg:order-1">
          <EditorCard icon={FileText} title="Шаблон" description="Название и формат этикетки">
            <div className="space-y-3">
              {hasPrintAccount() && legacyPrintTemplatesAvailable() && (
                <Button type="button" variant="outline" onClick={async () => {
                  try {
                    const imported = await importBrowserTemplates(templates);
                    setTemplates(imported.templates);
                    setActiveId(imported.selectedId);
                    setSelectedElementId(null);
                    toast.success('Шаблоны добавлены в аккаунт');
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : 'Не удалось перенести шаблоны');
                  }
                }}>Перенести шаблоны из этого браузера</Button>
              )}
              <Select value={activeTemplate.id} onValueChange={(value) => { setActiveId(value); setSelectedElementId(null); }}>
                <SelectTrigger className={constructorSelectClass}><SelectValue placeholder="Выберите шаблон" /></SelectTrigger>
                <SelectContent>{templates.map((template) => <SelectItem key={template.id} value={template.id}>{template.name}</SelectItem>)}</SelectContent>
              </Select>
              <div className="grid grid-cols-2 gap-2">
                <Button type="button" variant="outline" className={constructorButtonClass} onClick={createTemplate}><Plus className="mr-2 h-4 w-4" />Новый</Button>
                <Button type="button" variant="outline" className={constructorButtonClass} onClick={duplicateTemplate}><Copy className="mr-2 h-4 w-4" />Копия</Button>
              </div>
              <LabeledInput label="Название шаблона"><Input value={activeTemplate.name} onChange={(e) => updateActiveTemplate({ name: e.target.value })} className={constructorInputClass} /></LabeledInput>
              <div className="grid grid-cols-2 gap-2">
                <NumberControl label="Ширина, мм" ariaLabel="Ширина этикетки в миллиметрах" value={activeTemplate.paperWidthMm} bounds={[20, MAX_LABEL_WIDTH_MM]} onChange={(value) => updateActiveTemplate({ paperWidthMm: value })} />
                <NumberControl label="Высота, мм" ariaLabel="Высота этикетки в миллиметрах" value={activeTemplate.paperHeightMm} bounds={[15, MAX_LABEL_HEIGHT_MM]} onChange={(value) => updateActiveTemplate({ paperHeightMm: value })} />
              </div>
              <Button type="button" className={`${constructorPrimaryButtonClass} w-full`} onClick={saveAndUse}>
                <Save className="h-4 w-4" />
                Сохранить и использовать
              </Button>
              <Button type="button" variant="outline" className={`${constructorDangerButtonClass} w-full`} onClick={removeTemplate}>
                <Trash2 className="mr-2 h-4 w-4" />
                Удалить шаблон
              </Button>
            </div>
          </EditorCard>

        </section>

        <section className="order-1 min-w-0 lg:order-2 lg:sticky lg:top-[6.25rem]">
          <div className="border border-[#cad8eb] bg-white shadow-[0_16px_40px_rgba(38,62,102,.08)]">
            <div className="border-b border-[#dbe6f3] bg-white">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 bg-[#f8fbff] px-3 py-1.5 sm:px-4">
                <div className="flex flex-wrap items-center gap-0.5" role="group" aria-label="Добавить на макет">
                  <ToolButton icon={<BrandIcon name="qr-code" />} label="QR-код" onClick={() => addElement('qr')} />
                  <ToolButton icon={<Type className="h-4 w-4" />} label="Текст" onClick={() => addElement('text')} />
                  <ToolButton icon={<Square className="h-4 w-4" />} label="Рамка" onClick={() => addElement('rect')} />
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" variant="ghost" className={layoutToolClass} aria-label="Данные объекта">
                        <span className="sm:hidden">Поля</span>
                        <span className="hidden sm:inline">Данные объекта</span>
                        <ChevronDown className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      {PRINT_FIELD_OPTIONS.map(({ key, label }) => (
                        <DropdownMenuItem key={key} onSelect={() => addElement('field', key)}>
                          {label}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <div className="flex items-center gap-0.5 rounded-lg border border-[#d6e2f1] bg-white p-0.5" role="group" aria-label="Управление макетом">
                  <button type="button" onClick={() => setPanMode((enabled) => !enabled)} className="grid h-8 w-8 place-items-center rounded-md text-[#36557f] hover:bg-[#edf5ff] aria-pressed:bg-[#dcecff]" aria-label="Режим перемещения полотна" aria-pressed={panMode}><Hand className="h-4 w-4" /></button>
                  <button type="button" onClick={() => camera.zoomAt(1 / 1.2)} className="grid h-8 w-8 place-items-center rounded-md text-[#36557f] hover:bg-[#edf5ff]" aria-label="Уменьшить масштаб"><ZoomOut className="h-4 w-4" /></button>
                  <button type="button" onClick={fit} className="h-8 rounded-md px-2 text-[10.25pt] font-bold text-[#36557f] hover:bg-[#edf5ff]">Вся этикетка</button>
                  <button type="button" onClick={() => camera.zoomAt(1.2)} className="grid h-8 w-8 place-items-center rounded-md text-[#36557f] hover:bg-[#edf5ff]" aria-label="Увеличить масштаб"><ZoomIn className="h-4 w-4" /></button>
                </div>
              </div>
            </div>
            <div ref={sampleQr} hidden>
              <QRCode value={SAMPLE_VALUES.qrValue} />
              <canvas ref={previewCanvas} />
            </div>
            <svg
              ref={canvasRef}
              aria-label="Полотно этикетки"
              viewBox={camera.viewBox}
              className={`block h-[360px] w-full touch-none select-none bg-[#f4f7fb] sm:h-[520px] ${dragging ? 'cursor-grabbing' : panMode ? 'cursor-grab' : ''}`}
              onPointerDown={(event) => startCanvasAction(event)}
              onPointerMove={moveCanvasAction}
              onPointerUp={finishCanvasAction}
              onPointerCancel={finishCanvasAction}
              onLostPointerCapture={finishCanvasAction}
            >
              <defs>
                <pattern id={`${gridId}-small`} width="5" height="5" patternUnits="userSpaceOnUse">
                  <path d="M5 0H0V5" fill="none" stroke="#dce4ed" strokeWidth={0.7 * unit} />
                </pattern>
                <pattern id={gridId} width="25" height="25" patternUnits="userSpaceOnUse">
                  <rect width="25" height="25" fill={`url(#${gridId}-small)`} />
                  <path d="M25 0H0V25" fill="none" stroke="#bac9da" strokeWidth={unit} />
                </pattern>
              </defs>
              <rect
                x={camera.camera.x - camera.size.width * unit / 2}
                y={camera.camera.y - camera.size.height * unit / 2}
                width={camera.size.width * unit}
                height={camera.size.height * unit}
                fill={`url(#${gridId})`}
              />
              <image
                ref={previewImage}
                x={0}
                y={0}
                width={activeTemplate.paperWidthMm}
                height={activeTemplate.paperHeightMm}
                preserveAspectRatio="none"
                pointerEvents="none"
                role="img"
                aria-label="Предпросмотр печати этикетки"
              />
              <rect width={activeTemplate.paperWidthMm} height={activeTemplate.paperHeightMm} fill="none" stroke="#7188a4" vectorEffect="non-scaling-stroke" pointerEvents="none" />
              {activeTemplate.elements.map((element) => (
                <rect
                  key={element.id}
                  role="button"
                  tabIndex={0}
                  aria-label={KIND_LABELS[element.kind]}
                  onClick={() => setSelectedElementId(element.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setSelectedElementId(element.id);
                    }
                  }}
                  onPointerDown={(event) => startCanvasAction(event, element)}
                  className={`outline-none focus-visible:stroke-[#0284c7] focus-visible:[stroke-dasharray:4_3] ${panMode ? 'cursor-grab' : 'cursor-move'}`}
                  x={element.x}
                  y={element.y}
                  width={element.width}
                  height={element.height}
                  fill="transparent"
                  stroke={selectedElementId === element.id ? '#0284c7' : '#a9b9cb'}
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {selectedElement && !panMode && RESIZE_CORNERS.map((corner) => (
                <rect
                  key={corner}
                  data-resize-corner={corner}
                  x={selectedElement.x + (corner.endsWith('e') ? selectedElement.width : 0) - 5 * unit}
                  y={selectedElement.y + (corner.startsWith('s') ? selectedElement.height : 0) - 5 * unit}
                  width={10 * unit}
                  height={10 * unit}
                  fill="white"
                  stroke="#0284c7"
                  vectorEffect="non-scaling-stroke"
                  style={{ cursor: `${corner}-resize` }}
                  onPointerDown={(event) => startCanvasAction(event, selectedElement, corner)}
                />
              ))}
            </svg>
            <div className="flex items-start gap-2 border-t border-[#dbe6f3] bg-white px-4 py-3 text-[11px] leading-5 text-[#58709a]"><MousePointer2 className="mt-0.5 h-4 w-4 shrink-0 text-[#337fc8]" /><span>Выберите блок и потяните за угол. Перетаскивайте фон, чтобы перемещать полотно.</span></div>
          </div>
        </section>

        <section className="order-3 flex flex-col gap-4">
          <EditorCard icon={Square} title="Свойства элемента" description={selectedElement ? `Выбран: ${KIND_LABELS[selectedElement.kind]}` : 'Выберите элемент на макете'}>
          {selectedElement ? (
            <div>
              <div className="mb-4 flex items-center justify-between gap-2 border-b border-[#dbe6f3] pb-3">
                <span className="bg-[#edf5ff] px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#337fc8]">
                  {KIND_LABELS[selectedElement.kind]}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-9 w-9 rounded-lg border-rose-200 bg-white text-rose-700 shadow-none hover:bg-rose-50 hover:text-rose-800"
                  aria-label="Удалить выбранный элемент"
                  onClick={removeSelectedElement}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>

              <div className="flex flex-col gap-4">
                {selectedElement.kind === 'field' && (
                  <LabeledInput label="Данные объекта">
                    <Select value={selectedElement.fieldKey || 'name'} onValueChange={(value) => updateElement(selectedElement.id, { fieldKey: value as PrintTemplateFieldKey })}>
                      <SelectTrigger className={constructorSelectClass}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {PRINT_FIELD_OPTIONS.map((field) => (
                          <SelectItem key={field.key} value={field.key}>{field.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </LabeledInput>
                )}
                {selectedElement.kind === 'text' && (
                  <LabeledInput label="Текст">
                    <Textarea
                      value={selectedElement.text || ''}
                      onChange={(e) => updateTextElement(selectedElement, { text: e.target.value })}
                      className={`${constructorInputClass} min-h-24 resize-y leading-snug`}
                    />
                  </LabeledInput>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <NumberControl label="X, мм" value={selectedElement.x} onChange={(value) => updateElement(selectedElement.id, { x: clamp(value, 0, activeTemplate.paperWidthMm - selectedElement.width) })} />
                  <NumberControl label="Y, мм" value={selectedElement.y} onChange={(value) => updateElement(selectedElement.id, { y: clamp(value, 0, activeTemplate.paperHeightMm - selectedElement.height) })} />
                  <NumberControl label="Ширина" value={selectedElement.width} onChange={updateSelectedElementWidth} />
                  <NumberControl label="Высота" value={selectedElement.height} onChange={(value) => updateElement(selectedElement.id, { height: value })} />
                </div>
                {selectedElement.kind !== 'qr' && selectedElement.kind !== 'rect' && (
                  <>
                    <NumberControl label="Размер текста, мм" value={selectedElement.fontSize} onChange={updateSelectedTextFontSize} />
                    <LabeledInput label="Выравнивание">
                      <Select value={selectedElement.align} onValueChange={(value) => updateElement(selectedElement.id, { align: value as PrintTemplateElement['align'] })}>
                        <SelectTrigger className={constructorSelectClass}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="left">Слева</SelectItem>
                          <SelectItem value="center">По центру</SelectItem>
                          <SelectItem value="right">Справа</SelectItem>
                        </SelectContent>
                      </Select>
                    </LabeledInput>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="border border-dashed border-[#b9cbe0] bg-[#f8fbff] px-5 py-9 text-center">
              <MousePointer2 className="mx-auto mb-3 h-7 w-7 text-[#8aa5c8]" />
              <p className="text-xs font-bold text-[#36557f]">Выберите элемент на макете</p>
              <p className="mt-1 text-[11px] leading-5 text-[#6a7d99]">Здесь появятся его размер, положение и настройки текста.</p>
            </div>
          )}
          </EditorCard>

          <div className="flex gap-2 border border-[#c9d9ec] bg-[#f5f9ff] p-3 text-[11px] leading-5 text-[#58709a]"><Info className="mt-0.5 h-4 w-4 shrink-0 text-[#337fc8]" /><span>{hasPrintAccount() ? 'Шаблоны сохраняются в вашем аккаунте.' : 'Изменения сохраняются в этом браузере.'} Нажмите «Сохранить и использовать», чтобы выбрать шаблон для печати.</span></div>
        </section>
        </div>
      </div>
    </main>
  );
}

function EditorCard({ icon, title, description, children }: { icon: typeof FileText; title: string; description: string; children: ReactNode }) {
  const Icon = icon;
  return <div className="border border-[#cad8eb] bg-white shadow-[0_12px_30px_rgba(38,62,102,.06)]"><div className="border-b border-[#dbe6f3] bg-[#f8fbff] px-4 py-3"><PanelTitle icon={Icon} title={title} /><p className="mt-1 text-[11px] leading-4 text-[#6a7d99]">{description}</p></div><div className="p-4">{children}</div></div>;
}

const layoutToolClass = "h-8 gap-1.5 rounded-md px-2 text-xs font-semibold text-[#36557f] hover:bg-[#e7f0fc] hover:text-[#235f9e] focus-visible:ring-1 focus-visible:ring-[#337fc8] focus-visible:ring-offset-0";

function ToolButton({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" onClick={onClick} className={layoutToolClass}>
      {icon}
      {label}
    </Button>
  );
}

function PanelTitle({ icon: Icon, title }: { icon: typeof FileText; title: string }) {
  return (
    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.12em] text-[#294472]">
      <Icon className="h-4 w-4 text-[#337fc8]" />
      {title}
    </div>
  );
}

function LabeledInput({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <Label className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#6a7d99]">{label}</Label>
      {children}
    </label>
  );
}

function NumberControl({ label, ariaLabel, value, bounds, onChange }: {
  label: string;
  ariaLabel?: string;
  value: number;
  bounds?: readonly [min: number, max: number];
  onChange: (value: number) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const input = (
    <Input
      id={id}
      aria-label={ariaLabel || label}
      type="text"
      inputMode="decimal"
      value={draft ?? String(roundMm(value))}
      onChange={(event) => {
        if (/^\d*(?:[.,]\d*)?$/.test(event.target.value)) setDraft(event.target.value);
      }}
      onBlur={() => {
        const number = Number(draft?.replace(',', '.'));
        if (draft?.trim() && Number.isFinite(number)) onChange(bounds ? clamp(number, ...bounds) : number);
        setDraft(null);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
      className={`${constructorInputClass}${bounds ? ' min-w-0 px-1 text-center' : ''}`}
    />
  );
  if (!bounds) return <LabeledInput label={label}>{input}</LabeledInput>;

  const [min, max] = bounds;
  const stepClass = `${constructorButtonClass} size-7 shrink-0 p-0 sm:h-10`;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id} className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#6a7d99]">{label}</Label>
      <div className="flex items-center gap-1">
        <Button type="button" variant="outline" className={stepClass} aria-label={`Уменьшить: ${ariaLabel || label}`} disabled={value <= min} onClick={() => onChange(clamp(roundMm(value - 1), min, max))}>
          <Minus className="h-4 w-4" />
        </Button>
        {input}
        <Button type="button" variant="outline" className={stepClass} aria-label={`Увеличить: ${ariaLabel || label}`} disabled={value >= max} onClick={() => onChange(clamp(roundMm(value + 1), min, max))}>
          <Plus className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

function estimateTextHeightMm(text: string, widthMm: number, fontSizeMm: number) {
  const safeWidth = Math.max(1, widthMm);
  const safeFont = Math.max(1.8, fontSizeMm);
  const charsPerLine = Math.max(1, Math.floor(safeWidth / Math.max(0.7, safeFont * 0.48)));
  const lineCount = String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .reduce((total, rawLine) => {
      const normalized = rawLine.trim();
      if (!normalized) return total + 1;

      const words = normalized.split(/\s+/).filter(Boolean);
      let lines = 1;
      let used = 0;

      for (const word of words) {
        const len = word.length;
        if (len > charsPerLine) {
          if (used > 0) {
            lines += 1;
            used = 0;
          }
          lines += Math.max(0, Math.ceil(len / charsPerLine) - 1);
          used = len % charsPerLine || charsPerLine;
          continue;
        }

        const next = used === 0 ? len : used + 1 + len;
        if (next <= charsPerLine) {
          used = next;
        } else {
          lines += 1;
          used = len;
        }
      }

      return total + lines;
    }, 0);

  return Math.max(safeFont * 1.25 + 1, lineCount * safeFont * 1.12 + 1.5);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function roundMm(value: number) {
  return Math.round(value * 100) / 100;
}
