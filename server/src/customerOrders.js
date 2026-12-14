import { previewCustomerOrderOcr } from './customerOrderOcr.js';
const text = (value, limit = 2000) => String(value ?? '').trim().slice(0, limit);
const now = () => new Date().toISOString();

export function previewCustomerOrderLines(db, companyId, id, version) {
  const order = getCustomerOrder(db, companyId, id);
  if (!order) return null;
  if (order.status !== 'draft') throw new Error('Разбор OCR доступен только у черновика');
  checkVersion(order, version);
  const products = db.prepare('SELECT id,name,article,uom,status FROM production_products WHERE company_id=?').all(companyId);
  return { ...previewCustomerOrderOcr(order.sourceText, products), version: order.version };
}

export function initCustomerOrderSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS production_customer_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    number TEXT NOT NULL DEFAULT '', customer_name TEXT NOT NULL DEFAULT '', due_date TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'normal', notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','confirmed','cancelled')),
    version INTEGER NOT NULL DEFAULT 1, source_document_id INTEGER,
    source_document_name TEXT NOT NULL DEFAULT '', source_ocr_text TEXT NOT NULL DEFAULT '',
    confirmed_by INTEGER, confirmed_by_label TEXT NOT NULL DEFAULT '', confirmed_at TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_order_number ON production_customer_orders(company_id, number) WHERE number != '';
  CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_order_document ON production_customer_orders(company_id, source_document_id) WHERE source_document_id IS NOT NULL AND status != 'cancelled';
  CREATE TABLE IF NOT EXISTS production_customer_order_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    order_id INTEGER NOT NULL REFERENCES production_customer_orders(id) ON DELETE CASCADE,
    position INTEGER NOT NULL, raw_name TEXT NOT NULL DEFAULT '',
    product_id INTEGER REFERENCES production_products(id) ON DELETE SET NULL,
    product_name TEXT NOT NULL DEFAULT '', product_article TEXT NOT NULL DEFAULT '',
    quantity REAL NOT NULL DEFAULT 0, uom TEXT NOT NULL DEFAULT 'шт',
    demand_id INTEGER REFERENCES production_demands(id) ON DELETE RESTRICT,
    UNIQUE(company_id, order_id, position), UNIQUE(demand_id)
  ); CREATE INDEX IF NOT EXISTS idx_customer_order_lines ON production_customer_order_lines(company_id, order_id);`);
}

function hydrate(db, companyId, rows, detail = false) {
  if (!rows.length) return [];
  const hasShipments=Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='production_supply_events'").get());
  const shippedByDemand=new Map(hasShipments?db.prepare("SELECT demand_id,SUM(CASE WHEN kind='shipment' THEN quantity WHEN kind='shipment_return' THEN -quantity ELSE 0 END) n FROM production_supply_events WHERE company_id=? GROUP BY demand_id").all(companyId).map(row=>[row.demand_id,row.n]):[]);
  const shipped=id=>shippedByDemand.get(id)||0;
  const lines = db.prepare(`SELECT l.*, p.name AS current_name, p.article AS current_article, d.status AS demand_status
    FROM production_customer_order_lines l LEFT JOIN production_products p ON p.id=l.product_id AND p.company_id=l.company_id
    LEFT JOIN production_demands d ON d.id=l.demand_id AND d.company_id=l.company_id
    WHERE l.company_id=? AND l.order_id IN (${rows.map(() => '?').join(',')}) ORDER BY l.position`).all(companyId, ...rows.map(row => row.id));
  return rows.map(row => ({ id: row.id, number: row.number, customerName: row.customer_name, dueDate: row.due_date,
    priority: row.priority, notes: row.notes, status: row.status, version: row.version,
    fulfillmentStatus:row.status!=='confirmed'?'unconfirmed':lines.filter(l=>l.order_id===row.id).every(l=>shipped(l.demand_id)>=l.quantity)?'shipped':
      lines.some(l=>l.order_id===row.id&&shipped(l.demand_id)>0)?'partial':'open',
    sourceDocumentId: row.source_document_id, sourceDocumentName: row.source_document_name,
    ...(detail ? { sourceText: row.source_ocr_text } : {}), confirmedByLabel: row.confirmed_by_label,
    confirmedAt: row.confirmed_at || '', createdAt: row.created_at, updatedAt: row.updated_at,
    lines: lines.filter(line => line.order_id === row.id).map(line => ({ id: line.id, position: line.position,
      rawName: line.raw_name, productId: line.product_id, productName: line.product_name || line.current_name || '',
      productArticle: line.product_article || line.current_article || '', quantity: line.quantity, uom: line.uom,
      demandId: line.demand_id, demandStatus: line.demand_status || '', shippedQuantity:shipped(line.demand_id) })) }));
}
export function getCustomerOrder(db, companyId, id) {
  const row = db.prepare('SELECT * FROM production_customer_orders WHERE company_id=? AND id=?').get(companyId, id);
  return hydrate(db, companyId, row ? [row] : [], true)[0] || null;
}
export function listCustomerOrders(db, companyId, sourceDocumentId = null) {
  if (sourceDocumentId !== null && (!Number.isSafeInteger(sourceDocumentId) || sourceDocumentId <= 0)) throw new Error('Некорректная ссылка на документ');
  const params = sourceDocumentId === null ? [companyId] : [companyId, sourceDocumentId];
  return hydrate(db, companyId, db.prepare(`SELECT * FROM production_customer_orders WHERE company_id=? ${sourceDocumentId === null ? '' : 'AND source_document_id=?'} ORDER BY id DESC LIMIT 50`).all(...params));
}

function normalize(db, companyId, payload) {
  const dueDate = text(payload.dueDate);
  if (dueDate && (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || !Number.isFinite(Date.parse(dueDate)) || new Date(dueDate).toISOString().slice(0,10) !== dueDate)) throw new Error('Некорректная дата заказа');
  if (!Array.isArray(payload.lines) || !payload.lines.length || payload.lines.length > 100) throw new Error('Укажите от 1 до 100 строк заказа');
  const lines = payload.lines.map(line => {
    if (!line || typeof line !== 'object') throw new Error('Некорректная строка заказа');
    const productId = line.productId == null || line.productId === '' ? null : Number(line.productId);
    if (productId !== null && (!Number.isSafeInteger(productId) || !db.prepare('SELECT 1 FROM production_products WHERE company_id=? AND id=?').get(companyId, productId))) throw new Error('Изделие строки не найдено в компании');
    if (line.quantity != null && !['number','string'].includes(typeof line.quantity)) throw new Error('Некорректное количество строки');
    const quantity = Number(line.quantity ?? 0);
    if (!Number.isFinite(quantity) || quantity < 0 || quantity > 1e9) throw new Error('Некорректное количество строки');
    return { rawName: text(line.rawName, 500), productId, quantity: Math.round(quantity * 1000) / 1000, uom: text(line.uom, 50) || 'шт' };
  });
  return { number: text(payload.number, 100), customerName: text(payload.customerName, 300), dueDate,
    priority: ['low','normal','high','urgent'].includes(payload.priority) ? payload.priority : 'normal', notes: text(payload.notes), lines };
}
function replaceLines(db, companyId, orderId, lines) {
  db.prepare('DELETE FROM production_customer_order_lines WHERE company_id=? AND order_id=?').run(companyId, orderId);
  const insert = db.prepare('INSERT INTO production_customer_order_lines(company_id,order_id,position,raw_name,product_id,quantity,uom) VALUES(?,?,?,?,?,?,?)');
  lines.forEach((line, index) => insert.run(companyId, orderId, index + 1, line.rawName, line.productId, line.quantity, line.uom));
}
function checkVersion(order, version) {
  if (Number(version) !== order.version) throw new Error('Заказ изменён другим пользователем — откройте его заново');
}
function checkNumber(db, companyId, number, excludeId = 0) {
  if (number && db.prepare('SELECT 1 FROM production_customer_orders WHERE company_id=? AND number=? AND id!=?').get(companyId, number, excludeId)) throw new Error('Заказ с таким номером уже существует');
}

export function createCustomerOrder(db, companyId, payload = {}) {
  const data = normalize(db, companyId, payload);
  return db.transaction(() => {
    checkNumber(db, companyId, data.number);
    let document = null;
    if (payload.sourceDocumentId != null) {
      const id = Number(payload.sourceDocumentId);
      if (!Number.isSafeInteger(id)) throw new Error('Некорректная ссылка на документ');
      document = db.prepare('SELECT id,name,ocr_text FROM company_documents WHERE company_id=? AND id=?').get(companyId, id);
      if (!document) throw new Error('Документ не найден в компании');
      if (!document.ocr_text?.trim()) throw new Error('Сначала распознайте и сохраните текст документа');
      if (document.ocr_text.length > 200000) throw new Error('Текст документа слишком большой для заказа');
      if (db.prepare("SELECT 1 FROM production_customer_orders WHERE company_id=? AND source_document_id=? AND status!='cancelled'").get(companyId, id)) throw new Error('Для документа уже есть клиентский заказ — откройте его в производстве');
      if (db.prepare("SELECT 1 FROM production_demands WHERE company_id=? AND source_type='ocr_order' AND source_ref=? AND status!='cancelled'").get(companyId, `document:${id}`)) throw new Error('Для документа уже созданы потребности — используйте их вместо повторного импорта');
    }
    const timestamp = now();
    const result = db.prepare(`INSERT INTO production_customer_orders(company_id,number,customer_name,due_date,priority,notes,
      source_document_id,source_document_name,source_ocr_text,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
      .run(companyId, data.number, data.customerName, data.dueDate, data.priority, data.notes, document?.id || null, document?.name || '', document?.ocr_text || '', timestamp, timestamp);
    const id = Number(result.lastInsertRowid); replaceLines(db, companyId, id, data.lines);
    return getCustomerOrder(db, companyId, id);
  }).immediate();
}
export function updateCustomerOrder(db, companyId, id, payload = {}) {
  return db.transaction(() => {
    const current = getCustomerOrder(db, companyId, id); if (!current) return null;
    if (current.status !== 'draft') throw new Error('Изменять можно только черновик заказа');
    checkVersion(current, payload.version);
    const data = normalize(db, companyId, payload); checkNumber(db, companyId, data.number, id);
    db.prepare('UPDATE production_customer_orders SET number=?,customer_name=?,due_date=?,priority=?,notes=?,version=version+1,updated_at=? WHERE company_id=? AND id=?')
      .run(data.number, data.customerName, data.dueDate, data.priority, data.notes, now(), companyId, id);
    replaceLines(db, companyId, id, data.lines); return getCustomerOrder(db, companyId, id);
  }).immediate();
}
export function confirmCustomerOrder(db, companyId, id, version, actor = {}) {
  return db.transaction(() => {
    const order = getCustomerOrder(db, companyId, id); if (!order) return null;
    if (order.status === 'confirmed') {
      if (![order.version, order.version - 1].includes(Number(version))) checkVersion(order, version);
      return order;
    }
    if (order.status !== 'draft') throw new Error('Отменённый заказ нельзя подтвердить');
    checkVersion(order, version);
    if (!order.customerName || !order.dueDate) throw new Error('Для подтверждения укажите клиента и срок заказа');
    if (order.sourceDocumentId && db.prepare("SELECT 1 FROM production_demands WHERE company_id=? AND source_type='ocr_order' AND source_ref=? AND status!='cancelled'").get(companyId, `document:${order.sourceDocumentId}`)) throw new Error('Для документа уже созданы потребности — повторное подтверждение импорта недоступно');
    const products = order.lines.map(line => {
      const product = db.prepare('SELECT * FROM production_products WHERE company_id=? AND id=?').get(companyId, line.productId);
      if (!product || product.status === 'archived') throw new Error(`Сопоставьте строку ${line.position} с действующим изделием`);
      if (!(line.quantity > 0)) throw new Error(`Укажите количество строки ${line.position}`);
      if (line.uom !== product.uom) throw new Error(`Единица строки ${line.position} должна совпадать с изделием (${product.uom})`);
      return product;
    });
    const timestamp = now();
    const insert = db.prepare(`INSERT INTO production_demands(company_id,product_id,source_type,source_ref,customer_name,title,quantity,uom,due_date,priority,status,notes,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,'confirmed',?,?,?)`);
    order.lines.forEach((line, index) => {
      const product = products[index];
      const result = insert.run(companyId, product.id, order.sourceDocumentId ? 'ocr_order' : 'manual',
        order.sourceDocumentId ? `document:${order.sourceDocumentId}` : `customer-order:${id}:line:${line.id}`,
        order.customerName, `${order.number || `Заказ #${id}`} · ${product.name}`.slice(0,500), line.quantity, line.uom,
        order.dueDate, order.priority, `Клиентский заказ #${id}, строка ${line.position}. ${order.notes}`, timestamp, timestamp);
      db.prepare('UPDATE production_customer_order_lines SET demand_id=?,product_name=?,product_article=? WHERE company_id=? AND id=?')
        .run(Number(result.lastInsertRowid), product.name, product.article || '', companyId, line.id);
    });
    db.prepare("UPDATE production_customer_orders SET status='confirmed',version=version+1,confirmed_by=?,confirmed_by_label=?,confirmed_at=?,updated_at=? WHERE company_id=? AND id=?")
      .run(actor.id || null, text(actor.label,200), timestamp, timestamp, companyId, id);
    return getCustomerOrder(db, companyId, id);
  }).immediate();
}
export function cancelCustomerOrder(db, companyId, id, version) {
  return db.transaction(() => {
    const order = getCustomerOrder(db, companyId, id); if (!order) return null;
    if (order.status === 'cancelled') return order;
    if (order.status !== 'draft') throw new Error('Подтверждённый заказ нельзя отменить целиком: согласуйте связанные потребности');
    checkVersion(order, version);
    db.prepare("UPDATE production_customer_orders SET status='cancelled',version=version+1,updated_at=? WHERE company_id=? AND id=?").run(now(),companyId,id);
    return getCustomerOrder(db,companyId,id);
  }).immediate();
}
