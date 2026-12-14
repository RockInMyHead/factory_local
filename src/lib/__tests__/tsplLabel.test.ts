import { describe, it, expect } from 'vitest';
import { buildTsplLabel, escapeTsplText } from '@/lib/tsplLabel';

describe('tsplLabel', () => {

  describe('buildTsplLabel', () => {
    const defaultInput = {
      title: 'Товар А-001',
      subtitle: 'QR-код',
      qrValue: 'https://open-factory.ru/items/A001',
      footer: 'open-factory.ru',
    };

    it('должен генерировать TSPL для 60x30 мм этикетки', () => {
      const result = buildTsplLabel(defaultInput);

      expect(result).toContain('SIZE 60 mm,30 mm');
      expect(result).toContain('GAP 2 mm,0 mm');
      expect(result).toContain('DENSITY 8');
      expect(result).toContain('SPEED 3');
      expect(result).toContain('DIRECTION 1');
      expect(result).toContain('CLS');
      expect(result).toContain('PRINT 1');
    });

    it('должен содержать BOX, TEXT и QRCODE команды', () => {
      const result = buildTsplLabel(defaultInput);

      expect(result).toContain('BOX 12,12,468,228,2');
      expect(result).toContain('TEXT 16,58,"2",0,1,1,"Товар А-001"');
      expect(result).toContain('TEXT 16,96,"1",0,1,1,"QR-код"');
      expect(result).toContain('QRCODE 286,20,L,2,A,0,"https://open-factory.ru/items/A001"');
      expect(result).toContain('TEXT 16,196,"1",0,1,1,"open-factory.ru"');
    });

    it('должен использовать разделители строк \\r\\n', () => {
      const result = buildTsplLabel(defaultInput);
      expect(result).toContain('\r\n');
    });

    it('должен обрезать длинные строки', () => {
      const longTitle = 'Очень длинное название товара которое не влезет в этикетку';
      const longQr = 'https://example.com/' + 'a'.repeat(800);

      const result = buildTsplLabel({
        ...defaultInput,
        title: longTitle,
        qrValue: longQr,
      });

      // title обрезается до безопасной ширины левой колонки
      expect(result).not.toContain(longTitle);
      // qrValue обрезается до 700 символов
      const qrMatch = result.match(/QRCODE [^"]*"([^"]+)"/);
      expect(qrMatch![1].length).toBeLessThanOrEqual(700);
    });

    it('должен экранировать кавычки в значениях', () => {
      const result = buildTsplLabel({
        ...defaultInput,
        title: 'Товар "A-001"',
      });

      expect(result).toContain('"Товар \'A-001\'"');
      expect(result).not.toContain('"Товар "A-001""');
    });

    it('должен удалять управляющие символы из значений', () => {
      const result = buildTsplLabel({
        ...defaultInput,
        qrValue: 'line1\nline2\rline3\tline4',
      });

      const qrMatch = result.match(/QRCODE [^"]*"([^"]+)"/);
      const qrValue = qrMatch![1];
      expect(qrValue).not.toContain('\n');
      expect(qrValue).not.toContain('\r');
      expect(qrValue).not.toContain('\t');
    });

    it('должен корректно обрабатывать пустые значения', () => {
      const result = buildTsplLabel({
        title: '',
        subtitle: '',
        qrValue: '',
        footer: '',
      });

      expect(result).toContain('TEXT 16,58,"2",0,1,1,""');
      expect(result).toContain('QRCODE 286,20,L,2,A,0,""');
      expect(result).toContain('TEXT 16,196,"1",0,1,1,""');
    });

    it('должен завершаться пустой строкой', () => {
      const result = buildTsplLabel(defaultInput);
      expect(result.endsWith('\r\n')).toBe(true);
    });

    it('должен содержать все ожидаемые строки в правильном порядке', () => {
      const lines = buildTsplLabel(defaultInput).split('\r\n');
      const expectedCommands = [
        'SIZE',
        'GAP',
        'DENSITY',
        'SPEED',
        'DIRECTION',
        'CLS',
        'BOX',
        'TEXT',
        'TEXT',
        'QRCODE',
        'TEXT',
        'PRINT',
        '',
      ];

      expectedCommands.forEach((cmd, i) => {
        if (cmd === '') {
          expect(lines[i]).toBe('');
        } else {
          expect(lines[i]).toMatch(new RegExp(`^${cmd}`));
        }
      });
    });

    it('должен поддерживать специальные символы в QR-значении', () => {
      const specialQr = 'https://open-factory.ru/items/123?ref=test&lang=ru#section';
      const result = buildTsplLabel({ ...defaultInput, qrValue: specialQr });

      expect(result).toContain(specialQr);
    });
  });

  describe('escapeTsplText', () => {
    it('должен заменять двойные кавычки на одинарные', () => {
      expect(escapeTsplText('товар "A-001"')).toBe("товар 'A-001'");
    });

    it('должен удалять символы новой строки и табуляции', () => {
      expect(escapeTsplText('line1\nline2\rline3\tline4')).toBe('line1 line2 line3 line4');
    });

    it('должен обрезать пробелы по краям', () => {
      expect(escapeTsplText('  текст  ')).toBe('текст');
    });

    it('должен возвращать пустую строку для null/undefined значений', () => {
      expect(escapeTsplText(null as unknown as string)).toBe('');
      expect(escapeTsplText(undefined as unknown as string)).toBe('');
    });

    it('не должен изменять обычный текст без специальных символов', () => {
      expect(escapeTsplText('Hello World')).toBe('Hello World');
      expect(escapeTsplText('Товар А-001')).toBe('Товар А-001');
    });
  });
});
