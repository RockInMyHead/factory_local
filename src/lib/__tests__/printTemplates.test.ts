import { describe, it, expect, beforeEach } from 'vitest';
import {
  createDefaultPrintTemplate,
  createTemplateElement,
  loadPrintTemplates,
  savePrintTemplates,
  getSelectedPrintTemplateId,
  setSelectedPrintTemplateId,
  resolvePrintTemplate,
  getPrintFieldValue,
  getObjectTypeLabel,
  PRINT_TEMPLATE_STORAGE_KEY,
  PRINT_TEMPLATE_SELECTED_KEY,
  type PrintTemplate,
  type PrintObjectData,
} from '@/lib/printTemplates';

describe('printTemplates', () => {
  const mockLocalStorage = (() => {
    let store: Record<string, string> = {};
    return {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => { store[key] = value; },
      removeItem: (key: string) => { delete store[key]; },
      clear: () => { store = {}; },
    };
  })();

  beforeEach(() => {
    mockLocalStorage.clear();
    Object.defineProperty(window, 'localStorage', {
      value: mockLocalStorage,
      writable: true,
    });
  });

  describe('createDefaultPrintTemplate', () => {
    it('должен создать шаблон с правильными параметрами', () => {
      const template = createDefaultPrintTemplate();

      expect(template.id).toBe('default-qr-label');
      expect(template.name).toBe('QR этикетка 60x30');
      expect(template.paperWidthMm).toBe(60);
      expect(template.paperHeightMm).toBe(30);
    });

    it('должен содержать 5 элементов по умолчанию', () => {
      const template = createDefaultPrintTemplate();
      expect(template.elements).toHaveLength(5);
    });

    it('должен содержать QR, поля name/location/dimensions и текст', () => {
      const template = createDefaultPrintTemplate();

      expect(template.elements[0].kind).toBe('qr');
      expect(template.elements[1].kind).toBe('field');
      expect(template.elements[1].fieldKey).toBe('name');
      expect(template.elements[2].kind).toBe('field');
      expect(template.elements[2].fieldKey).toBe('location');
      expect(template.elements[3].kind).toBe('field');
      expect(template.elements[3].fieldKey).toBe('dimensions');
      expect(template.elements[4].kind).toBe('text');
      expect(template.elements[4].text).toBe('open-factory.ru');
    });
  });

  describe('createTemplateElement', () => {
    it('должен создать элемент QR с размерами 24x24 по умолчанию', () => {
      const el = createTemplateElement('qr');
      expect(el.kind).toBe('qr');
      expect(el.width).toBe(24);
      expect(el.height).toBe(24);
    });

    it('должен создать поле с fieldKey=name по умолчанию', () => {
      const el = createTemplateElement('field');
      expect(el.kind).toBe('field');
      expect(el.fieldKey).toBe('name');
    });

    it('должен применить переданные параметры', () => {
      const el = createTemplateElement('qr', { x: 10, y: 20, fontSize: 6 });
      expect(el.x).toBe(10);
      expect(el.y).toBe(20);
      expect(el.fontSize).toBe(6);
    });

    it('должен иметь значения по умолчанию для всех свойств', () => {
      const el = createTemplateElement('text');
      expect(el.kind).toBe('text');
      expect(el.id).toBeTruthy();
      expect(el.x).toBe(4);
      expect(el.y).toBe(4);
      expect(el.fontWeight).toBe('700');
      expect(el.align).toBe('left');
      expect(el.text).toBe('Текст');
    });
  });

  describe('loadPrintTemplates / savePrintTemplates', () => {
    it('должен возвращать шаблон по умолчанию, если ничего не сохранено', () => {
      const templates = loadPrintTemplates();
      expect(templates).toHaveLength(1);
      expect(templates[0].id).toBe('default-qr-label');
    });

    it('должен сохранять и загружать пользовательские шаблоны', () => {
      const custom: PrintTemplate = {
        id: 'custom-1',
        name: 'Мой шаблон',
        paperWidthMm: 100,
        paperHeightMm: 50,
        elements: [
          createTemplateElement('qr', { x: 2, y: 2, width: 30, height: 30 }),
          createTemplateElement('field', { x: 35, y: 5, width: 60, height: 8, fieldKey: 'name', fontSize: 5 }),
        ],
      };

      savePrintTemplates([custom]);
      const loaded = loadPrintTemplates();

      expect(loaded).toHaveLength(1);
      expect(loaded[0].name).toBe('Мой шаблон');
      expect(loaded[0].paperWidthMm).toBe(100);
      expect(loaded[0].paperHeightMm).toBe(50);
      expect(loaded[0].elements).toHaveLength(2);
    });

    it('должен возвращать шаблон по умолчанию при повреждённых данных', () => {
      mockLocalStorage.setItem(PRINT_TEMPLATE_STORAGE_KEY, '{broken json');
      const templates = loadPrintTemplates();
      expect(templates).toHaveLength(1);
      expect(templates[0].id).toBe('default-qr-label');
    });

    it('должен нормализовать элементы при загрузке (обрезать за границы)', () => {
      const badTemplate = JSON.stringify([{
        id: 'bad',
        name: 'Bad',
        paperWidthMm: 50,
        paperHeightMm: 30,
        elements: [
          { id: 'e1', kind: 'field', x: 100, y: 100, width: 200, height: 50, fontSize: 30, fontWeight: 'invalid', align: 'unknown' },
        ],
      }]);
      mockLocalStorage.setItem(PRINT_TEMPLATE_STORAGE_KEY, badTemplate);

      const templates = loadPrintTemplates();
      const el = templates[0].elements[0];

      expect(el.x).toBeLessThanOrEqual(50);
      expect(el.y).toBeLessThanOrEqual(30);
      expect(el.fontWeight).toBe('700');
      expect(el.align).toBe('left');
    });
  });

  describe('selected template', () => {
    it('должен возвращать пустую строку, если шаблон не выбран', () => {
      expect(getSelectedPrintTemplateId()).toBe('');
    });

    it('должен сохранять и возвращать ID выбранного шаблона', () => {
      setSelectedPrintTemplateId('custom-1');
      expect(getSelectedPrintTemplateId()).toBe('custom-1');
    });
  });

  describe('resolvePrintTemplate', () => {
    it('должен возвращать первый шаблон, если выбранного нет', () => {
      const template = resolvePrintTemplate();
      expect(template.id).toBe('default-qr-label');
    });

    it('должен возвращать выбранный шаблон', () => {
      const custom: PrintTemplate = {
        id: 'custom-2',
        name: 'Custom',
        paperWidthMm: 60,
        paperHeightMm: 30,
        elements: [],
      };
      savePrintTemplates([createDefaultPrintTemplate(), custom]);
      setSelectedPrintTemplateId('custom-2');

      const template = resolvePrintTemplate();
      expect(template.id).toBe('custom-2');
    });

    it('должен возвращать шаблон по умолчанию, если хранилище пустое', () => {
      mockLocalStorage.removeItem(PRINT_TEMPLATE_STORAGE_KEY);
      const template = resolvePrintTemplate();
      expect(template.id).toBe('default-qr-label');
    });
  });

  describe('getPrintFieldValue', () => {
    const sampleData: PrintObjectData = {
      objectType: 'box',
      objectId: 'B-001',
      name: 'Коробка с товаром',
      qrValue: 'https://open-factory.ru/box/B-001',
      company: 'ООО Пример',
      location: 'Стеллаж A3',
      dimensions: '400x300x200',
      quantity: '5',
      weight: '2.5 кг',
      contentsCount: '12 шт',
      printedAt: '07.07.2026 22:00',
    };

    it('должен возвращать значения всех полей', () => {
      expect(getPrintFieldValue(sampleData, 'objectType')).toBe('box');
      expect(getPrintFieldValue(sampleData, 'name')).toBe('Коробка с товаром');
      expect(getPrintFieldValue(sampleData, 'location')).toBe('Стеллаж A3');
      expect(getPrintFieldValue(sampleData, 'qrValue')).toBe('https://open-factory.ru/box/B-001');
      expect(getPrintFieldValue(sampleData, 'printedAt')).toBe('07.07.2026 22:00');
    });

    it('должен возвращать пустую строку для отсутствующих полей', () => {
      const empty = {} as PrintObjectData;
      expect(getPrintFieldValue(empty, 'name')).toBe('');
    });
  });

  describe('getObjectTypeLabel', () => {
    it('должен возвращать правильные метки для типов объектов', () => {
      expect(getObjectTypeLabel('box')).toBe('Коробка');
      expect(getObjectTypeLabel('pallet')).toBe('Палета');
      expect(getObjectTypeLabel('shelf')).toBe('Стеллаж');
      expect(getObjectTypeLabel('zone')).toBe('Зона');
    });

    it('должен возвращать "Товар" для неизвестного типа', () => {
      expect(getObjectTypeLabel('item')).toBe('Товар');
    });
  });
});
