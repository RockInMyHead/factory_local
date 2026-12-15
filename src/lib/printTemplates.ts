import { toast } from 'sonner';
import { hasPrintAccount, loadAccountTemplates, selectedAccountTemplateId, saveAccountTemplates, importAccountTemplates } from './printAccount.js';
import type { WarehouseObjectType } from '@/store/warehouseStore';

export type PrintTemplateElementKind = 'field' | 'text' | 'qr' | 'rect';

export type PrintTemplateFieldKey =
  | 'objectType'
  | 'objectId'
  | 'name'
  | 'qrValue'
  | 'company'
  | 'location'
  | 'dimensions'
  | 'quantity'
  | 'batchNumber'
  | 'weight'
  | 'contentsCount'
  | 'printedAt';

export interface PrintTemplateElement {
  id: string;
  kind: PrintTemplateElementKind;
  x: number;
  y: number;
  width: number;
  height: number;
  fieldKey?: PrintTemplateFieldKey;
  text?: string;
  fontSize: number;
  fontWeight: '400' | '700' | '900';
  align: 'left' | 'center' | 'right';
}

export interface PrintTemplate {
  id: string;
  name: string;
  paperWidthMm: number;
  paperHeightMm: number;
  elements: PrintTemplateElement[];
}

export interface PrintObjectData {
  objectType: string;
  objectId: string;
  name: string;
  qrValue: string;
  company: string;
  location: string;
  dimensions: string;
  quantity: string;
  batchNumber?: string;
  weight: string;
  contentsCount: string;
  printedAt: string;
}

export const MAX_LABEL_WIDTH_MM = 210;
export const MAX_LABEL_HEIGHT_MM = 297;

export const PRINT_TEMPLATE_STORAGE_KEY = 'smartspace_print_templates_v1';
export const PRINT_TEMPLATE_SELECTED_KEY = 'smartspace_selected_print_template_v1';

export const PRINT_FIELD_LABELS: Record<PrintTemplateFieldKey, string> = {
  objectType: 'Тип объекта',
  objectId: 'ID объекта',
  name: 'Название / ID из 1С',
  qrValue: 'Данные QR',
  company: 'Компания',
  location: 'Место',
  dimensions: 'Габариты',
  quantity: 'Количество',
  batchNumber: 'Партия',
  weight: 'Вес',
  contentsCount: 'Содержимое',
  printedAt: 'Дата печати',
};

export const PRINT_FIELD_OPTIONS: Array<{ key: PrintTemplateFieldKey; label: string }> = Object.entries(PRINT_FIELD_LABELS).map(
  ([key, label]) => ({ key: key as PrintTemplateFieldKey, label }),
);

export function createDefaultPrintTemplate(): PrintTemplate {
  return {
    id: 'default-qr-label',
    name: 'QR этикетка 60x30',
    paperWidthMm: 60,
    paperHeightMm: 30,
    elements: [
      createTemplateElement('qr', { x: 2, y: 3, width: 23, height: 23 }),
      createTemplateElement('field', { x: 27, y: 4, width: 30, height: 7, fieldKey: 'name', fontSize: 4, fontWeight: '900' }),
      createTemplateElement('field', { x: 27, y: 12, width: 30, height: 5, fieldKey: 'location', fontSize: 3.2, fontWeight: '700' }),
      createTemplateElement('field', { x: 27, y: 18, width: 30, height: 5, fieldKey: 'dimensions', fontSize: 3.2, fontWeight: '700' }),
      createTemplateElement('text', { x: 27, y: 24, width: 30, height: 4, text: 'open-factory.ru', fontSize: 2.8, fontWeight: '700' }),
    ],
  };
}

export function createTemplateElement(
  kind: PrintTemplateElementKind,
  patch: Partial<PrintTemplateElement> = {},
): PrintTemplateElement {
  const id = `el_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  return {
    id,
    kind,
    x: patch.x ?? 4,
    y: patch.y ?? 4,
    width: patch.width ?? (kind === 'qr' ? 24 : 32),
    height: patch.height ?? (kind === 'qr' ? 24 : 6),
    fieldKey: patch.fieldKey ?? (kind === 'field' ? 'name' : undefined),
    text: patch.text ?? (kind === 'text' ? 'Текст' : ''),
    fontSize: patch.fontSize ?? 4,
    fontWeight: patch.fontWeight ?? '700',
    align: patch.align ?? 'left',
  };
}

export function importBrowserTemplates(current: PrintTemplate[]) {
  return importAccountTemplates(current, normalizePrintTemplate);
}

function syncTemplates(templates: PrintTemplate[], id: string) {
  return saveAccountTemplates(templates, id, normalizePrintTemplate).then(() => true).catch(error => {
    toast.error(error.message, {id: 'print-template-save'});
    return false;
  });
}

export function loadPrintTemplates(): PrintTemplate[] {
  if (hasPrintAccount()) return loadAccountTemplates(normalizePrintTemplate, createDefaultPrintTemplate);
  if (typeof window === 'undefined') return [createDefaultPrintTemplate()];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PRINT_TEMPLATE_STORAGE_KEY) || '[]');
    const templates = Array.isArray(parsed) ? parsed.map(normalizePrintTemplate).filter(Boolean) as PrintTemplate[] : [];
    return templates.length ? templates : [createDefaultPrintTemplate()];
  } catch {
    return [createDefaultPrintTemplate()];
  }
}

export function savePrintTemplates(templates: PrintTemplate[], selectedId = getSelectedPrintTemplateId()) {
  if (hasPrintAccount()) return syncTemplates(templates, selectedId);
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(PRINT_TEMPLATE_STORAGE_KEY, JSON.stringify(templates.map(normalizePrintTemplate).filter(Boolean)));
}

export function getSelectedPrintTemplateId(): string {
  if (hasPrintAccount()) return selectedAccountTemplateId();
  if (typeof window === 'undefined') return '';
  return window.localStorage.getItem(PRINT_TEMPLATE_SELECTED_KEY) || '';
}

export function setSelectedPrintTemplateId(id: string) {
  if (hasPrintAccount()) return syncTemplates(loadPrintTemplates(), id);
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(PRINT_TEMPLATE_SELECTED_KEY, id);
}

export function resolvePrintTemplate(): PrintTemplate {
  const templates = loadPrintTemplates();
  const selectedId = getSelectedPrintTemplateId();
  return templates.find((template) => template.id === selectedId) || templates[0] || createDefaultPrintTemplate();
}

export function getPrintFieldValue(data: PrintObjectData, key: PrintTemplateFieldKey): string {
  return String(data[key] || '');
}

export function getObjectTypeLabel(type: WarehouseObjectType): string {
  if (type === 'box') return 'Коробка';
  if (type === 'pallet') return 'Палета';
  if (type === 'shelf') return 'Стеллаж';
  if (type === 'zone') return 'Зона';
  return 'Товар';
}

export function normalizePrintTemplate(raw: unknown): PrintTemplate | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Partial<PrintTemplate>;
  const paperWidthMm = clamp(Number(row.paperWidthMm) || 60, 20, MAX_LABEL_WIDTH_MM);
  const paperHeightMm = clamp(Number(row.paperHeightMm) || 30, 15, MAX_LABEL_HEIGHT_MM);
  const elements = Array.isArray(row.elements)
    ? row.elements.map((element) => normalizeElement(element, paperWidthMm, paperHeightMm)).filter(Boolean) as PrintTemplateElement[]
    : [];
  return {
    id: String(row.id || `template_${Date.now()}`),
    name: String(row.name || 'Шаблон печати').slice(0, 80),
    paperWidthMm,
    paperHeightMm,
    elements,
  };
}

function normalizeElement(raw: unknown, paperWidthMm: number, paperHeightMm: number): PrintTemplateElement | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Partial<PrintTemplateElement>;
  const kind = row.kind === 'text' || row.kind === 'qr' || row.kind === 'rect' || row.kind === 'field' ? row.kind : 'field';
  const x = clamp(Number(row.x) || 0, 0, paperWidthMm - 1);
  const y = clamp(Number(row.y) || 0, 0, paperHeightMm - 1);
  const width = clamp(Number(row.width) || 10, 1, paperWidthMm - x);
  const height = clamp(Number(row.height) || 5, 1, paperHeightMm - y);
  const fieldKey = row.fieldKey && row.fieldKey in PRINT_FIELD_LABELS ? row.fieldKey : kind === 'field' ? 'name' : undefined;
  return {
    id: String(row.id || `el_${Date.now()}`),
    kind,
    x,
    y,
    width,
    height,
    fieldKey,
    text: String(row.text || ''),
    fontSize: clamp(Number(row.fontSize) || 4, 1.8, 20),
    fontWeight: row.fontWeight === '400' || row.fontWeight === '900' ? row.fontWeight : '700',
    align: row.align === 'center' || row.align === 'right' ? row.align : 'left',
  };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}


export function isOneCGuid(value: string) {
  return /^\{?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\}?$/i.test(value);
}

export function getBoxPrintContents(items: ReadonlyArray<{ name: string; batchNumber?: string; oneCId?: string }>, catalogCodes: Readonly<Record<string, string>> = {}) {
  const names = items.map(item => item.name.trim()).filter(Boolean);
  const batches = items.map(item => item.batchNumber?.trim()).filter(Boolean);
  return {
    contentsCount: [...new Set(names)].join('\n') || (items.length ? 'Без названия' : 'Пусто'),
    objectId: [...new Set(items.map(item => {
      const id = item.oneCId?.trim() || '';
      return isOneCGuid(id) ? catalogCodes[id] : id;
    }).filter(Boolean))].join('\n'),
    batchNumber: [...new Set(batches)].join(', '),
  };
}

export function formatItemPrintName(name: string, oneCId?: string, catalogCode?: string) {
  const id = catalogCode?.trim() || oneCId?.trim();
  return id && id !== name.trim() ? `${name} / ${id}` : name;
}

export function formatWarehousePrintLocation(
  location: string,
  rooms: ReadonlyArray<{ id: string; name: string }>,
  roomId?: string | null,
) {
  const name = rooms.find(room => room.id === roomId)?.name.trim() || '';
  return [name, location].filter(Boolean).join(' · ');
}
