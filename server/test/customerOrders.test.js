import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { initProductionSchema, createProductionProduct, createProductionDemand, updateProductionDemand,
  deleteProductionDemand, deleteProductionProduct, updateProductionProduct, createMrpRunForDemand, createCrpRunForDemand, createProductionOrderFromDemand } from '../src/production.js';
import { saveWorkCenter } from '../src/productionCapacity.js';
import { createCustomerOrder, updateCustomerOrder, getCustomerOrder, listCustomerOrders, confirmCustomerOrder, cancelCustomerOrder, previewCustomerOrderLines } from '../src/customerOrders.js';

// Planning fixtures use fixed November and December 2026 due dates.
test.beforeEach(t => t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-15T12:00:00Z') }));

function fixture(t) {
  const db = new Database(':memory:'); t.after(() => db.close());
  db.exec(`CREATE TABLE companies(id INTEGER PRIMARY KEY,name TEXT); INSERT INTO companies VALUES(1,'A'),(2,'B');
    CREATE TABLE items(id TEXT PRIMARY KEY,company_id INTEGER,name TEXT,quantity REAL);
    CREATE TABLE company_documents(id INTEGER PRIMARY KEY,company_id INTEGER,name TEXT,ocr_text TEXT);
    INSERT INTO company_documents VALUES(7,1,'Заказ.pdf','Насос 3 шт; Узел 4 шт'),(8,2,'Чужой.pdf','Secret');`);
  initProductionSchema(db);
  const products = ['Насос','Узел'].map(name => createProductionProduct(db, 1, { name, article: name, uom: 'шт',
    routings: [{ operations: [{ name: 'Сборка', workCenter: 'Цех', runMinutesPerUnit: 1 }] }] }));
  const foreign = createProductionProduct(db, 2, { name: 'Чужое изделие' });
  const payload = { number: 'К-123', customerName: 'Покупатель', dueDate: '2026-11-20', priority: 'high', notes: 'Проверить',
    lines: products.map((product, index) => ({ rawName: `Строка OCR ${index+1}`, productId: product.id, quantity: index + 3, uom: 'шт' })) };
  return { db, products, foreign, payload };
}
const demandCount = db => db.prepare('SELECT COUNT(*) AS n FROM production_demands').get().n;

test('OCR preview uses the saved snapshot, respects tenant/version/status and never writes orders or demands', t => {
  const { db, payload, products } = fixture(t);
  db.prepare('UPDATE company_documents SET ocr_text=? WHERE id=7').run('Насос 3 шт\nЧужое изделие 2 шт');
  const order = createCustomerOrder(db, 1, { ...payload, sourceDocumentId: 7 });
  db.prepare('UPDATE company_documents SET ocr_text=? WHERE id=7').run('Changed source');
  const before = getCustomerOrder(db, 1, order.id);
  const result = previewCustomerOrderLines(db, 1, order.id, order.version);
  assert.equal(result.lines[0].productId, products[0].id);
  assert.equal(result.lines[1].productId, null);
  assert.deepEqual(getCustomerOrder(db, 1, order.id), before); assert.equal(demandCount(db), 0);
  assert.equal(previewCustomerOrderLines(db, 2, order.id, order.version), null);
  assert.throws(() => previewCustomerOrderLines(db, 1, order.id, 0), /изменён другим/);
  confirmCustomerOrder(db, 1, order.id, order.version);
  assert.throws(() => previewCustomerOrderLines(db, 1, order.id, 2), /только у черновика/);
});

test('confirmation creates linked demands once and keeps the existing MRP/CRP flow', t => {
  const { db, products, payload } = fixture(t);
  const draft = createCustomerOrder(db, 1, payload); assert.equal(demandCount(db), 0);
  const confirmed = confirmCustomerOrder(db, 1, draft.id, draft.version, { id: 12, label: 'Иван' });
  assert.equal(confirmed.confirmedByLabel, 'Иван'); assert.ok(confirmed.confirmedAt);
  assert.deepEqual(confirmed.lines.map(row => row.quantity), [3,4]);
  assert.equal(new Set(confirmed.lines.map(row => row.demandId)).size, 2);
  confirmCustomerOrder(db, 1, draft.id, draft.version, { id: 20, label: 'Другой' });
  assert.equal(demandCount(db), 2); assert.equal(getCustomerOrder(db,1,draft.id).confirmedByLabel, 'Иван');
  const rows = db.prepare('SELECT * FROM production_demands ORDER BY id').all();
  assert.deepEqual(rows.map(row => row.product_id), products.map(row => row.id));
  assert.ok(rows.every(row => row.status === 'confirmed' && row.customer_name === payload.customerName && row.due_date === payload.dueDate));
  saveWorkCenter(db, 1, { name: 'Цех', shiftMinutes: 480, shiftsPerDay: 1, resourceCount: 1, workingDays: [1,2,3,4,5,6,7] });
  createMrpRunForDemand(db, 1, rows[0].id); createCrpRunForDemand(db, 1, rows[0].id);
  assert.equal(createProductionOrderFromDemand(db, 1, rows[0].id).quantity, 3);
});

test('incomplete drafts are saved but confirmation validates every line without partial demands', t => {
  const { db, payload } = fixture(t);
  const draft = createCustomerOrder(db, 1, { ...payload, lines: [payload.lines[0], { rawName: 'Не найдено', quantity: 0, productId: null }] });
  assert.throws(() => confirmCustomerOrder(db,1,draft.id,1), /Сопоставьте строку 2/);
  assert.equal(demandCount(db), 0); assert.equal(getCustomerOrder(db,1,draft.id).status, 'draft');
  const updated = updateCustomerOrder(db,1,draft.id,{...payload,version:1,lines:[payload.lines[0],{...payload.lines[1],uom:'кг'}]});
  assert.throws(() => confirmCustomerOrder(db,1,draft.id,updated.version), /Единица строки 2/);
  assert.equal(demandCount(db), 0);
});

test('database failure while creating a later line rolls back the whole confirmation', t => {
  const { db, payload } = fixture(t); const draft=createCustomerOrder(db,1,payload);
  db.exec("CREATE TRIGGER fail_line BEFORE INSERT ON production_demands WHEN NEW.quantity=4 BEGIN SELECT RAISE(ABORT,'write failed'); END");
  assert.throws(() => confirmCustomerOrder(db,1,draft.id,1), /write failed/);
  assert.equal(demandCount(db),0); const current=getCustomerOrder(db,1,draft.id);
  assert.equal(current.version,1); assert.ok(current.lines.every(row => row.demandId === null));
  db.exec('DROP TRIGGER fail_line'); confirmCustomerOrder(db,1,draft.id,1); assert.equal(demandCount(db),2);
});

test('version guard prevents stale save or confirmation and confirmed rows cannot be edited', t => {
  const { db, payload }=fixture(t); const draft=createCustomerOrder(db,1,payload);
  const updated=updateCustomerOrder(db,1,draft.id,{...payload,version:1,customerName:'Новый клиент'});
  assert.equal(updated.version,2);
  assert.throws(() => updateCustomerOrder(db,1,draft.id,{...payload,version:1}), /изменён другим/);
  assert.throws(() => confirmCustomerOrder(db,1,draft.id,1), /изменён другим/);
  const confirmed=confirmCustomerOrder(db,1,draft.id,2);
  assert.throws(() => confirmCustomerOrder(db,1,draft.id,1), /изменён другим/);
  assert.throws(() => updateCustomerOrder(db,1,draft.id,{...payload,version:confirmed.version}), /только черновик/);
  assert.throws(() => cancelCustomerOrder(db,1,draft.id,confirmed.version), /нельзя отменить целиком/);
  assert.throws(() => updateProductionDemand(db,1,confirmed.lines[0].demandId,{quantity:100}), /закреплены клиентским/);
  assert.throws(() => updateProductionDemand(db,1,confirmed.lines[0].demandId,{sourceRef:'other'}), /закреплены клиентским/);
  assert.throws(() => deleteProductionDemand(db,1,confirmed.lines[0].demandId), /клиентским заказом/);
  assert.throws(() => deleteProductionProduct(db,1,payload.lines[0].productId), /клиентский заказ/);
  assert.throws(() => updateProductionProduct(db,1,payload.lines[0].productId,{uom:'кг'}), /закреплена подтверждённым/);
});

test('all operations are tenant-scoped and reject cross-company products or OCR documents', t => {
  const { db, payload, foreign }=fixture(t); const draft=createCustomerOrder(db,1,payload);
  assert.equal(getCustomerOrder(db,2,draft.id),null); assert.equal(listCustomerOrders(db,2).length,0);
  assert.equal(updateCustomerOrder(db,2,draft.id,payload),null); assert.equal(confirmCustomerOrder(db,2,draft.id,1),null);
  assert.equal(cancelCustomerOrder(db,2,draft.id,1),null);
  assert.throws(() => createCustomerOrder(db,1,{...payload,number:'Другой',lines:[{...payload.lines[0],productId:foreign.id}]}), /не найдено в компании/);
  assert.throws(() => createCustomerOrder(db,1,{...payload,number:'Другой',sourceDocumentId:8}), /Документ не найден/);
});

test('OCR snapshot survives source changes, duplicate imports and legacy demand creation are blocked', t => {
  const { db, payload }=fixture(t); const draft=createCustomerOrder(db,1,{...payload,sourceDocumentId:7});
  db.exec("UPDATE company_documents SET ocr_text='Changed' WHERE id=7");
  assert.equal(getCustomerOrder(db,1,draft.id).sourceText,'Насос 3 шт; Узел 4 шт');
  assert.equal('sourceText' in listCustomerOrders(db,1)[0],false);
  assert.equal(listCustomerOrders(db,1,7).length,1);
  assert.equal(listCustomerOrders(db,2,7).length,0);
  assert.throws(() => createCustomerOrder(db,1,{...payload,number:'Другой',sourceDocumentId:7}), /уже есть клиентский/);
  assert.throws(() => createProductionDemand(db,1,{productId:payload.lines[0].productId,title:'Старый мост',quantity:3,sourceType:'ocr_order',sourceRef:'document:7'}), /клиентский заказ/);
  confirmCustomerOrder(db,1,draft.id,1); assert.equal(demandCount(db),2);
  assert.ok(db.prepare('SELECT source_ref FROM production_demands').all().every(row => row.source_ref==='document:7'));
  initProductionSchema(db); assert.equal(demandCount(db),2); assert.equal(getCustomerOrder(db,1,draft.id).status,'confirmed');
});

test('draft cancellation creates no demands and allows a fresh OCR draft', t => {
  const { db, payload }=fixture(t); const draft=createCustomerOrder(db,1,{...payload,sourceDocumentId:7});
  const cancelled=cancelCustomerOrder(db,1,draft.id,1); assert.equal(cancelled.status,'cancelled');
  cancelCustomerOrder(db,1,draft.id,1); assert.equal(demandCount(db),0);
  assert.throws(() => confirmCustomerOrder(db,1,draft.id,2), /Отменённый/);
  const replacement=createCustomerOrder(db,1,{...payload,number:'Новый номер',sourceDocumentId:7}); assert.notEqual(replacement.id,draft.id);
});

test('validation and numbering failures leave no partial orders or rows', t => {
  const { db, payload }=fixture(t);
  for (const patch of [{lines:[]},{lines:[null]},{lines:[{quantity:-1}]},{dueDate:'2026-02-30'},{dueDate:'2026-11-20junk'}]) assert.throws(() => createCustomerOrder(db,1,{...payload,...patch}));
  assert.equal(listCustomerOrders(db,1).length,0);
  createCustomerOrder(db,1,payload); assert.throws(() => createCustomerOrder(db,1,payload), /номер/);
  assert.equal(listCustomerOrders(db,1).length,1);
});


test('legacy OCR demand blocks a second import and saved OCR snapshot survives source deletion', t => {
  const { db, payload }=fixture(t);
  createProductionDemand(db,1,{productId:payload.lines[0].productId,title:'Ранее созданная потребность',quantity:3,sourceType:'ocr_order',sourceRef:'document:7'});
  assert.throws(() => createCustomerOrder(db,1,{...payload,sourceDocumentId:7}), /уже созданы потребности/);
  assert.equal(listCustomerOrders(db,1).length,0);
  db.exec("INSERT INTO company_documents VALUES(9,1,'Новый.pdf','Проверенный текст')");
  const draft=createCustomerOrder(db,1,{...payload,sourceDocumentId:9});
  db.exec('DELETE FROM company_documents WHERE id=9');
  assert.equal(getCustomerOrder(db,1,draft.id).sourceText,'Проверенный текст');
  confirmCustomerOrder(db,1,draft.id,1);
  assert.equal(getCustomerOrder(db,1,draft.id).status,'confirmed');
});


test('a cancelled legacy OCR demand cannot be reopened after the document moves to a customer order', t => {
  const { db, payload }=fixture(t);
  const legacy=createProductionDemand(db,1,{productId:payload.lines[0].productId,title:'Старый импорт',quantity:3,sourceType:'ocr_order',sourceRef:'document:7'});
  updateProductionDemand(db,1,legacy.id,{status:'cancelled'});
  createCustomerOrder(db,1,{...payload,sourceDocumentId:7});
  assert.throws(() => updateProductionDemand(db,1,legacy.id,{status:'confirmed'}), /обрабатывается клиентским заказом/);
});
