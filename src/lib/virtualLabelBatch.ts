import { boxFields, itemFields, parseSpecs } from '../../shared/virtualLabel.mjs';

export type LabelKind = 'item' | 'box';
export type LabelSpecs = {
  unitsPerBox?: number | null;
  weightKg?: number | null;
  widthMm?: number | null;
  depthMm?: number | null;
  heightMm?: number | null;
};
export type SpecInput = Partial<Record<keyof LabelSpecs, string>>;
export type Entry = { id: string; name: string } & LabelSpecs;

export function makeSeries(first: string, name: string, count: number): Entry[] {
  const start = first.trim(), digits = start.match(/\d+$/)?.[0];
  if (!start || !name.trim() || !Number.isInteger(count) || count < 1 || count > 1000) return [];
  return Array.from({length: count}, (_, i) => ({
    id: count === 1 ? start : digits
      ? start.slice(0, -digits.length) + String(BigInt(digits) + BigInt(i)).padStart(digits.length, '0')
      : start + '-' + String(i + 1).padStart(4, '0'),
    name: name.trim(),
  }));
}

export function prepareBatch(kind: LabelKind, defaults: SpecInput, source: string | Entry[]) {
  const entries: Entry[] = [];
  const keys = kind === 'box' ? boxFields : itemFields;
  const ids = new Set<string>();
  const rows = typeof source === 'string' ? source.split(/\r?\n/).filter(line => line.trim()) : source;
  if (rows.length > 1000) return { entries, error: 'В одной партии может быть до 1 000 этикеток.' };
  for (const row of rows) {
    const line = 'Строка ' + (entries.length + 1) + '. ';
    let id: string, name: string;
    const input = { ...defaults };
    if (typeof row === 'string') {
      const separator = row.includes('\t') ? '\t' : ';';
      const cells = row.split(separator).map(cell => cell.trim());
      // Preserve names containing semicolons in the original two-column format.
      if (separator === ';' && cells.length > 2 && cells.length !== 2 + keys.length) {
        cells.splice(1, cells.length, row.slice(row.indexOf(';') + 1).trim());
      }
      if (cells.length > 2 + keys.length) return { entries: [], error: line + 'Слишком много столбцов.' };
      [id, name] = cells;
      keys.forEach((key: keyof LabelSpecs, i: number) => {
        if (cells[i + 2]) input[key] = cells[i + 2];
      });
    } else {
      ({ id, name } = row);
    }
    if (!id || !name || id.length > 48 || name.length > 120) {
      return { entries: [], error: line + 'Укажите ID до 48 символов и название до 120 символов.' };
    }
    if (ids.has(id.toLowerCase())) return { entries: [], error: line + 'Повторяется ID ' + id + '.' };
    ids.add(id.toLowerCase());
    try {
      entries.push({id, name, ...parseSpecs(kind, input)});
    } catch (e) {
      return { entries: [], error: (typeof source === 'string' ? line : '') + (e as Error).message };
    }
  }
  return { entries, error: '' };
}

const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 6 });
export function batchTotals(rows: LabelSpecs[]) {
  if (!rows.length) return '';
  const totals: string[] = [];
  if (rows.every(r => r.unitsPerBox != null)) {
    totals.push(format.format(rows.reduce((n, r) => n + r.unitsPerBox, 0)) + ' шт.');
  }
  if (rows.every(r => r.weightKg != null)) {
    totals.push(format.format(rows.reduce((n, r) => n + Math.round(r.weightKg * 1e6), 0) / 1e6) + ' кг');
  }
  return totals.join(' · ');
}
