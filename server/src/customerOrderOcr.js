const fold = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/ё/g, 'е').replace(/[–—−]/g, '-').replace(/\s+/g, ' ').trim();
const units = new Map(Object.entries({ 'шт': 'шт', 'шт.': 'шт', pcs: 'шт', pc: 'шт', 'кг': 'кг', kg: 'кг', 'г': 'г', 'т': 'т', 'м': 'м', m: 'м', 'мм': 'мм', 'л': 'л', 'компл': 'компл', 'компл.': 'компл', 'упак': 'упак', 'упак.': 'упак', 'рул': 'рул', 'рул.': 'рул' }));
const unit = value => units.get(fold(value)) || null;
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const withUnit = /^([+-]?\d+(?:[.,]\d+)?)\s*(шт\.?|pcs|pc|кг|kg|г|т|мм|м|m|л|компл\.?|упак\.?|рул\.?)$/iu;
const inline = /^(.*?)\s+([+-]?\d+(?:[.,]\d+)?)\s*(шт\.?|pcs|pc|кг|kg|г|т|мм|м|m|л|компл\.?|упак\.?|рул\.?)$/iu;
const stripPosition = value => value.replace(/^\s*\d+[.)]\s+/, '').replace(/\s*[-:;]\s*$/, '').trim();

function cellsFor(line) {
  const cleaned = line.replace(/^\s*\|/, '').replace(/\|\s*$/, '');
  return cleaned.split(/[;\t|]|\s{2,}/).map(value => value.trim());
}
function headerFor(cells) {
  const labels = cells.map(value => fold(value).replace(/[^\p{L}\p{N}]/gu, ''));
  const name = labels.findIndex(value => /^(наименование(?:товара)?|товар|изделие|описание)$/.test(value));
  const quantity = labels.findIndex(value => /^(количество|колво|qty)$/.test(value));
  if (name < 0 || quantity < 0) return null;
  return { name, quantity, unit: labels.findIndex(value => /^(ед|едизм|единица|единицаизмерения|uom)$/.test(value)),
    article: labels.findIndex(value => /^(артикул|код|sku)$/.test(value)) };
}
function parseRow(raw, header) {
  const cells = cellsFor(raw);
  if (header) {
    const embedded = withUnit.exec(cells[header.quantity] || '');
    const explicit = header.unit >= 0 ? unit(cells[header.unit]) : null;
    if (header.unit >= 0 && !explicit) return null;
    if (embedded && explicit && explicit !== unit(embedded[2])) return null;
    return { rawName: [cells[header.name], header.article >= 0 ? cells[header.article] : ''].filter(Boolean).join(' '),
      quantityText: embedded?.[1] || cells[header.quantity] || '', uom: explicit || (embedded ? unit(embedded[2]) : null) };
  }
  if (cells.length === 3 && unit(cells[2])) return { rawName: stripPosition(cells[0]), quantityText: cells[1], uom: unit(cells[2]) };
  if (cells.length === 2) {
    const match = withUnit.exec(cells[1]);
    if (match) return { rawName: stripPosition(cells[0]), quantityText: match[1], uom: unit(match[2]) };
  }
  if (cells.length !== 1) return null;
  const match = inline.exec(raw);
  if (match && /\d\s*(?:шт\.?|кг|kg|pcs|мм|м|л|компл\.?)(?:\s|[,;]|$)/iu.test(match[1])) return null;
  return match ? { rawName: stripPosition(match[1]), quantityText: match[2], uom: unit(match[3]) } : null;
}

export function previewCustomerOrderOcr(sourceText, products) {
  const source = String(sourceText || '');
  if (!source.trim()) throw new Error('В заказе нет сохранённого OCR-текста');
  if (source.length > 200000) throw new Error('OCR-текст слишком большой для разбора');
  const rawLines = source.split(/\r?\n/);
  if (rawLines.length > 2000) throw new Error('В OCR-тексте больше 2000 строк — требуется ручная проверка документа');
  const catalog = products.filter(product => product.status !== 'archived').map(product => ({ ...product,
    normalizedName: fold(product.name), normalizedUnit: unit(product.uom),
    articlePattern: product.article?.trim() ? new RegExp(`(?<![\\p{L}\\p{N}._/\\-])${escape(fold(product.article))}(?![\\p{L}\\p{N}._/\\-])`, 'u') : null }));
  const lines = [], skipped = [];
  let header = null;
  rawLines.forEach((original, index) => {
    const raw = original.trim(); if (!raw) return;
    const lineNumber = index + 1;
    const nextHeader = headerFor(cellsFor(raw));
    if (nextHeader) { header = nextHeader; skipped.push({ lineNumber, text: raw, reason: 'Заголовок таблицы' }); return; }
    if (/^(итого|всего|ндс|сумма|стоимость|к оплате|общий вес)(?:\s|[:;|]|$)/iu.test(raw) || /^[|:\s-]+$/.test(raw)) {
      skipped.push({ lineNumber, text: raw, reason: 'Служебная строка' }); return;
    }
    const parsed = parseRow(raw, header);
    const numeric = parsed?.quantityText?.trim() || '';
    if (!parsed?.rawName || !parsed.uom || !/^\d+(?:[.,]\d{1,3})?$/.test(numeric) || Number(numeric.replace(',', '.')) <= 0 || Number(numeric.replace(',', '.')) > 1e9) {
      skipped.push({ lineNumber, text: raw, reason: 'Не удалось однозначно выделить название, положительное количество и единицу' }); return;
    }
    const description = fold(parsed.rawName);
    const articleMatches = catalog.filter(product => product.articlePattern?.test(description));
    const matches = articleMatches.length ? articleMatches : catalog.filter(product => product.normalizedName === description);
    const chosen = matches.length === 1 ? matches[0] : null;
    const unitMatches = chosen && chosen.normalizedUnit === parsed.uom;
    const match = !matches.length ? 'unmatched' : matches.length > 1 ? 'ambiguous' : !unitMatches ? 'unit_mismatch' : articleMatches.length ? 'article' : 'name';
    lines.push({ lineNumber, sourceLine: raw, rawName: parsed.rawName, quantity: Number(numeric.replace(',', '.')), uom: parsed.uom,
      productId: unitMatches ? chosen.id : null, productName: unitMatches ? chosen.name : '', match,
      issue: match === 'unmatched' ? 'Изделие не найдено: выберите вручную' : match === 'ambiguous' ? 'Найдено несколько изделий: выберите вручную'
        : match === 'unit_mismatch' ? `Единица изделия (${chosen.uom}) отличается от OCR: проверьте вручную` : '',
      candidates: matches.slice(0, 10).map(product => ({ id: product.id, name: product.name, article: product.article, uom: product.uom })), candidateCount: matches.length });
  });
  if (lines.length > 100) throw new Error('Найдено больше 100 позиций — автоматическое заполнение этого заказа недоступно');
  return { lines, skipped, sourceLineCount: rawLines.filter(value => value.trim()).length };
}
