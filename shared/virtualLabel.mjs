// Values are per QR, never totals for the print run. Empty fields mean unknown.
export const boxFields = ['unitsPerBox', 'weightKg', 'widthMm', 'depthMm', 'heightMm'];
export const itemFields = boxFields.slice(1);

function positive(value, label, decimals) {
  if (value == null || value === '') return null;
  const text = typeof value === 'string' ? value.trim().replace(',', '.') : '';
  if (typeof value !== 'number' && !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) {
    throw Error(label + ' — введите положительное число.');
  }
  const n = typeof value === 'number' ? value : Number(text);
  if (!decimals) {
    if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw Error('В коробке должно быть целое число товаров от 1 до 2 147 483 647.');
  } else if (!(n > 0 && n < 1000000) || Number(n.toFixed(decimals)) !== n) {
    throw Error(label + ' — число больше нуля и меньше 1 000 000, до ' + decimals + ' знаков после запятой.');
  }
  return n;
}

export function parseSpecs(kind, row) {
  const unitsPerBox = positive(row.unitsPerBox, 'Количество в коробке', 0);
  if (unitsPerBox != null && kind !== 'box') throw Error('Количество в коробке доступно только для коробок.');
  const weightKg = positive(row.weightKg, 'Масса', 6);
  const widthMm = positive(row.widthMm, 'Ширина', 3);
  const depthMm = positive(row.depthMm, 'Глубина', 3);
  const heightMm = positive(row.heightMm, 'Высота', 3);
  const dimensions = [widthMm, depthMm, heightMm].filter(v => v != null);
  if (dimensions.length && dimensions.length !== 3) throw Error('Укажите ширину, глубину и высоту или оставьте все три поля пустыми.');
  return { unitsPerBox, weightKg, widthMm, depthMm, heightMm };
}

const decimal = n => String(n).replace('.', ',');

export function labelDetails({unitsPerBox, weightKg, widthMm, depthMm, heightMm}) {
  const units = unitsPerBox ? decimal(unitsPerBox) + ' шт.' : '';
  const mass = weightKg ? decimal(weightKg) + ' кг' : '';
  const dimensions = widthMm && depthMm && heightMm
    ? [widthMm, depthMm, heightMm].map(decimal).join(' × ') + ' мм' : '';
  return [[units, mass].filter(Boolean).join(' · '), dimensions].filter(Boolean);
}
