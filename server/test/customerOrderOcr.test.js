import test from 'node:test';
import assert from 'node:assert/strict';
import { previewCustomerOrderOcr as preview } from '../src/customerOrderOcr.js';
const products = [
  { id: 1, name: 'Насос', article: 'P-1', uom: 'шт', status: 'active' },
  { id: 2, name: 'Профиль', article: 'ПР.2', uom: 'м', status: 'active' },
];
test('extracts explicit quantities and exact catalog matches while accounting for every source line', () => {
  const result = preview('Заказ 123\n1. Насос 3 шт\nПрофиль ПР.2; 2,5; м\nНеизвестное 4 кг\nИтого: 100 руб', products);
  assert.deepEqual(result.lines.map(row => [row.productId, row.quantity, row.uom]), [[1,3,'шт'],[2,2.5,'м'],[null,4,'кг']]);
  assert.equal(result.lines.length + result.skipped.length, result.sourceLineCount);
});
test('table headers separate quantity from price, and unknown units are rejected', () => {
  const result = preview('Артикул | Наименование | Кол-во | Ед. изм. | Цена\nP-1 | Насос | 3 | шт | 1200\nP-1 | Насос | 5 шт | ящик | 10', products);
  assert.equal(result.lines.length, 1); assert.equal(result.lines[0].quantity, 3); assert.equal(result.lines[0].productId, 1);
  assert.equal(result.skipped.length, 2);
});
test('duplicates, mismatched units, archived products and article substrings never auto-match', () => {
  const catalog = [...products, { ...products[0], id: 3 }, { id: 4, name: 'Старое', article: 'OLD', uom: 'шт', status: 'archived' }];
  assert.deepEqual(preview('P-1 2 шт\nПрофиль 3 шт\nOLD 1 шт\nXP-1X 2 шт', catalog).lines.map(row => [row.productId,row.match]),
    [[null,'ambiguous'],[null,'unit_mismatch'],[null,'unmatched'],[null,'unmatched']]);
  assert.equal(preview('P-1-A 2 шт', products).lines[0].productId, null);
});
test('dates, totals, negative amounts, prices and multiple positions on one line are not guessed', () => {
  const result = preview('Насос 20.10.2026\nНасос -3 шт\nНасос 0 шт\nНасос; 3; 1200; шт\nНасос 3 шт; Профиль 4 м\nИтого 3 шт\nP-1 3 шт и P-1 5 шт', products);
  assert.equal(result.lines.length, 0); assert.equal(result.skipped.length, 7);
  assert.throws(() => preview('', products), /нет сохранённого/);
  assert.throws(() => preview('Насос 1 шт\n'.repeat(101), products), /100 позиций/);
});
