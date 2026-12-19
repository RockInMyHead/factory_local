import { describe, expect, it } from 'vitest';
import { batchTotals, makeSeries, prepareBatch } from '@/lib/virtualLabelBatch';
import { labelDetails } from '../../shared/virtualLabel.mjs';

describe('virtual warehouse label batches', () => {
  const specs = { unitsPerBox: '24', weightKg: '8,5', widthMm: '400', depthMm: '300', heightMm: '200' };
  it('keeps the number of QR codes separate from the number of pieces', () => {
    const {entries, error} = prepareBatch('box', specs, makeSeries('B-0001', 'Гайка М8', 1000));
    expect(error).toBe('');
    expect(entries).toHaveLength(1000);
    expect(entries[999].id).toBe('B-1000');
    expect(labelDetails(entries[0])).toEqual(['24 шт. · 8,5 кг', '400 × 300 × 200 мм']);
    expect(batchTotals(entries).replace(/\s/g,' ')).toMatch(/^24 000 шт. · 8 ?500 кг$/);
  });
  it('uses defaults for old Excel lists and supports individual boxes', () => {
    const {entries} = prepareBatch('box', specs, 'A\tКрепёж\nB\tГайки\t30\t2,45\t300\t200\t150\nC;Болты;10;1;600;500;400');
    expect(labelDetails(entries[0])).toEqual(['24 шт. · 8,5 кг', '400 × 300 × 200 мм']);
    expect(labelDetails(entries[1])).toEqual(['30 шт. · 2,45 кг', '300 × 200 × 150 мм']);
    expect(batchTotals(entries)).toBe('64 шт. · 11,95 кг');
    expect(batchTotals([entries[1],{}])).toBe('');
  });
  it('keeps unknowns blank and separates unit sizes from box sizes', () => {
    const {entries} = prepareBatch('item', {}, 'T1;Гайка; М8\nT2\tВинт\t0,001\t2,5\t2\t10');
    expect(entries[0].name).toBe('Гайка; М8');
    expect(labelDetails(entries[0])).toEqual([]);
    expect(labelDetails(entries[1])).toEqual(['0,001 кг', '2,5 × 2 × 10 мм']);
  });
  it.each(['0','-3','1.5','2e2','нет'])('blocks invalid units %s before issuing any codes', unitsPerBox => {
    const {entries, error} = prepareBatch('box', {unitsPerBox}, 'B-1\tКрепёж\t20\nB-2\tКрепёж');
    expect(error).toMatch(/Строка 2/);
    expect(entries).toHaveLength(0);
  });
  it('rejects incomplete dimensions and duplicate IDs', () => {
    expect(prepareBatch('box', {widthMm: '30'}, 'B\tКоробка').error).toMatch(/высоту/);
    expect(prepareBatch('box', {}, 'B\tКрепёж\nb\tГайки').error).toMatch(/Повторяется/);
  });
});
