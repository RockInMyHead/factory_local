import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Copy,
  FileText,
  Grip,
  Plus,
  QrCode,
  Save,
  Square,
  Trash2,
  Type,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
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
  PRINT_FIELD_LABELS,
  PRINT_FIELD_OPTIONS,
  createDefaultPrintTemplate,
  createTemplateElement,
  loadPrintTemplates,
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

const constructorButtonClass =
  'rounded-xl border-slate-300 bg-white text-xs text-slate-950 hover:bg-slate-100 hover:text-slate-950';
const constructorPrimaryButtonClass =
  'rounded-xl bg-slate-950 text-xs font-bold text-white hover:bg-slate-800 hover:text-white';
const constructorDangerButtonClass =
  'rounded-xl border-rose-200 bg-rose-50 text-xs font-bold text-rose-700 hover:bg-rose-100 hover:text-rose-800';
const constructorInputClass =
  'rounded-xl border-slate-300 bg-white text-slate-950 placeholder:text-slate-400 focus-visible:ring-sky-500';
const constructorSelectClass =
  'rounded-xl border-slate-300 bg-white text-slate-950 hover:bg-slate-100 hover:text-slate-950 focus:ring-sky-500';

export default function PrintConstructor() {
  const navigate = useNavigate();
  const [templates, setTemplates] = useState<PrintTemplate[]>(() => loadPrintTemplates());
  const [activeId, setActiveId] = useState(() => loadPrintTemplates()[0]?.id || createDefaultPrintTemplate().id);
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);

  const activeTemplate = useMemo(
    () => templates.find((template) => template.id === activeId) || templates[0] || createDefaultPrintTemplate(),
    [activeId, templates],
  );
  const selectedElement = activeTemplate.elements.find((element) => element.id === selectedElementId) || null;
  const previewScale = Math.min(7, Math.max(2.2, 520 / Math.max(activeTemplate.paperWidthMm, activeTemplate.paperHeightMm)));

  useEffect(() => {
    savePrintTemplates(templates);
    if (!templates.some((template) => template.id === activeId)) {
      setActiveId(templates[0]?.id || '');
    }
  }, [activeId, templates]);

  const updateActiveTemplate = (patch: Partial<PrintTemplate>) => {
    setTemplates((current) =>
      current.map((template) => (template.id === activeTemplate.id ? { ...template, ...patch } : template)),
    );
  };

  const updateElement = (id: string, patch: Partial<PrintTemplateElement>) => {
    updateActiveTemplate({
      elements: activeTemplate.elements.map((element) => (element.id === id ? { ...element, ...patch } : element)),
    });
  };

  const updateTextElement = (element: PrintTemplateElement, patch: Partial<PrintTemplateElement>) => {
    const next = { ...element, ...patch };
    const autoHeight = estimateTextHeightMm(next.text || '', next.width, next.fontSize);
    updateElement(element.id, {
      ...patch,
      height: clamp(autoHeight, 1, activeTemplate.paperHeightMm - next.y),
    });
  };

  const updateSelectedElementWidth = (value: number) => {
    if (!selectedElement) return;
    const width = clamp(value, 1, activeTemplate.paperWidthMm - selectedElement.x);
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

  const saveAndUse = () => {
    savePrintTemplates(templates);
    setSelectedPrintTemplateId(activeTemplate.id);
    toast.success(`Шаблон выбран для печати: ${activeTemplate.name}`);
  };

  const startDrag = (element: PrintTemplateElement) => (event: React.PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = { x: element.x, y: element.y };

    const onMove = (moveEvent: PointerEvent) => {
      const dx = (moveEvent.clientX - startX) / previewScale;
      const dy = (moveEvent.clientY - startY) / previewScale;
      updateElement(element.id, {
        x: clamp(origin.x + dx, 0, activeTemplate.paperWidthMm - element.width),
        y: clamp(origin.y + dy, 0, activeTemplate.paperHeightMm - element.height),
      });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    setSelectedElementId(element.id);
  };

  return (
    <main className="min-h-screen bg-[linear-gradient(180deg,#f8fafc_0%,#edf2f8_100%)] text-slate-950">
      <header className="sticky top-0 z-20 border-b border-white/70 bg-white/90 px-3 py-3 backdrop-blur-md sm:px-5">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Button type="button" variant="outline" size="icon" className={constructorButtonClass} onClick={() => navigate('/app')}>
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-black uppercase tracking-[0.12em] text-slate-950">Конструктор печати</h1>
              <p className="truncate text-[11px] text-slate-500">Шаблоны хранятся у пользователя, база данных не изменяется</p>
            </div>
          </div>
          <Button type="button" className={constructorPrimaryButtonClass} onClick={saveAndUse}>
            <Save className="mr-2 h-4 w-4" />
            Использовать
          </Button>
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl gap-4 px-3 py-4 lg:grid-cols-[18rem_minmax(0,1fr)_20rem] sm:px-5">
        <section className="flex flex-col gap-3">
          <PanelTitle icon={FileText} title="Шаблоны" />
          <Select value={activeTemplate.id} onValueChange={(value) => { setActiveId(value); setSelectedElementId(null); }}>
            <SelectTrigger className={constructorSelectClass}>
              <SelectValue placeholder="Выберите шаблон" />
            </SelectTrigger>
            <SelectContent>
              {templates.map((template) => (
                <SelectItem key={template.id} value={template.id}>{template.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="outline" className={constructorButtonClass} onClick={createTemplate}>
              <Plus className="mr-2 h-4 w-4" />
              Новый
            </Button>
            <Button type="button" variant="outline" className={constructorButtonClass} onClick={duplicateTemplate}>
              <Copy className="mr-2 h-4 w-4" />
              Копия
            </Button>
          </div>

          <div className="rounded-2xl border border-white/70 bg-white/90 p-3 shadow-sm">
            <div className="flex flex-col gap-3">
              <LabeledInput label="Название">
                <Input value={activeTemplate.name} onChange={(e) => updateActiveTemplate({ name: e.target.value })} className={constructorInputClass} />
              </LabeledInput>
              <div className="grid grid-cols-2 gap-2">
                <LabeledInput label="Ширина, мм">
                  <Input type="number" min={20} max={210} value={activeTemplate.paperWidthMm} onChange={(e) => updateActiveTemplate({ paperWidthMm: clamp(Number(e.target.value) || 60, 20, 210) })} className={constructorInputClass} />
                </LabeledInput>
                <LabeledInput label="Высота, мм">
                  <Input type="number" min={15} max={297} value={activeTemplate.paperHeightMm} onChange={(e) => updateActiveTemplate({ paperHeightMm: clamp(Number(e.target.value) || 30, 15, 297) })} className={constructorInputClass} />
                </LabeledInput>
              </div>
            </div>
          </div>

          <PanelTitle icon={Plus} title="Добавить" />
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="outline" className={constructorButtonClass} onClick={() => addElement('qr')}>
              <QrCode className="mr-2 h-4 w-4" />
              QR
            </Button>
            <Button type="button" variant="outline" className={constructorButtonClass} onClick={() => addElement('text')}>
              <Type className="mr-2 h-4 w-4" />
              Текст
            </Button>
            <Button type="button" variant="outline" className={constructorButtonClass} onClick={() => addElement('rect')}>
              <Square className="mr-2 h-4 w-4" />
              Рамка
            </Button>
          </div>

          <div className="rounded-2xl border border-white/70 bg-white/90 p-3 shadow-sm">
            <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Динамические данные</p>
            <div className="flex flex-col gap-2">
              {PRINT_FIELD_OPTIONS.map((field) => (
                <button
                  key={field.key}
                  type="button"
                  onClick={() => addElement('field', field.key)}
                  className="flex min-h-9 items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-left text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-950"
                >
                  <span>{field.label}</span>
                  <Plus className="h-3.5 w-3.5" />
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="min-w-0">
          <PanelTitle icon={Grip} title="Лист" />
          <div className="mt-3 overflow-auto rounded-2xl border border-white/70 bg-slate-100 p-4 shadow-inner">
            <div
              className="relative mx-auto bg-white shadow-[0_18px_50px_rgba(15,23,42,0.16)]"
              style={{
                width: activeTemplate.paperWidthMm * previewScale,
                height: activeTemplate.paperHeightMm * previewScale,
                backgroundImage: 'linear-gradient(#e2e8f0 1px, transparent 1px), linear-gradient(90deg, #e2e8f0 1px, transparent 1px)',
                backgroundSize: `${5 * previewScale}px ${5 * previewScale}px`,
              }}
            >
              {activeTemplate.elements.map((element) => (
                <button
                  key={element.id}
                  type="button"
                  onPointerDown={startDrag(element)}
                  className={`absolute box-border flex items-start overflow-hidden border text-left ${
                    selectedElementId === element.id ? 'border-sky-600 ring-2 ring-sky-200' : 'border-slate-300'
                  } ${element.kind === 'rect' ? 'bg-slate-50/70' : 'bg-white/90'}`}
                  style={{
                    left: element.x * previewScale,
                    top: element.y * previewScale,
                    width: element.width * previewScale,
                    height: element.height * previewScale,
                    fontSize: Math.max(8, element.fontSize * previewScale * 0.52),
                    fontWeight: Number(element.fontWeight),
                    justifyContent: element.align === 'center' ? 'center' : element.align === 'right' ? 'flex-end' : 'flex-start',
                    padding: element.kind === 'qr' ? 2 : 4,
                  }}
                >
                  {element.kind === 'qr' ? (
                    <QrCode className="h-full w-full text-slate-950" />
                  ) : element.kind === 'rect' ? null : (
                    <span
                      className="block max-h-full w-full overflow-hidden whitespace-pre-wrap break-all leading-tight"
                      style={{ textAlign: element.align }}
                    >
                      {element.kind === 'field' && element.fieldKey ? SAMPLE_VALUES[element.fieldKey] : element.text}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="flex flex-col gap-3">
          <PanelTitle icon={Square} title="Элемент" />
          {selectedElement ? (
            <div className="rounded-2xl border border-white/70 bg-white/90 p-3 shadow-sm">
              <div className="mb-3 flex items-center justify-between gap-2">
                <span className="rounded-full bg-slate-100 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-600">
                  {KIND_LABELS[selectedElement.kind]}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="rounded-xl border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 hover:text-rose-800"
                  onClick={() => {
                    updateActiveTemplate({ elements: activeTemplate.elements.filter((element) => element.id !== selectedElement.id) });
                    setSelectedElementId(null);
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>

              <div className="flex flex-col gap-3">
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
                  <NumberControl label="Высота" value={selectedElement.height} onChange={(value) => updateElement(selectedElement.id, { height: clamp(value, 1, activeTemplate.paperHeightMm - selectedElement.y) })} />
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
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-4 py-10 text-center text-xs text-slate-500">
              Выберите элемент на листе или добавьте поле из списка
            </div>
          )}

          <Button type="button" variant="outline" className={constructorDangerButtonClass} onClick={removeTemplate}>
            <Trash2 className="mr-2 h-4 w-4" />
            Удалить шаблон
          </Button>
        </section>
      </div>
    </main>
  );
}

function PanelTitle({ icon: Icon, title }: { icon: typeof FileText; title: string }) {
  return (
    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.16em] text-slate-600">
      <Icon className="h-4 w-4 text-sky-700" />
      {title}
    </div>
  );
}

function LabeledInput({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <Label className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">{label}</Label>
      {children}
    </label>
  );
}

function NumberControl({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <LabeledInput label={label}>
      <Input
        type="number"
        step={0.5}
        value={Math.round(value * 10) / 10}
        onChange={(e) => onChange(Number(e.target.value) || 0)}
        className={constructorInputClass}
      />
    </LabeledInput>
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
