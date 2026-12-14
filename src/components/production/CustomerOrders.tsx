import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

type Product = { id?: number; name: string; article: string; uom: string; status: string };
type Line = { id?: number; rawName: string; productId: number | null; productName?: string; quantity: number; uom: string; demandId?: number | null; demandStatus?: string; shippedQuantity?:number };
type Order = { id?: number; number: string; customerName: string; dueDate: string; priority: string; notes: string;
  status: string; version?: number; sourceDocumentId?: number | null; sourceDocumentName?: string; sourceText?: string;
  confirmedByLabel?: string; confirmedAt?: string; fulfillmentStatus?:string; lines: Line[] };
type Request = <T>(url: string, options?: RequestInit) => Promise<T>;
type OcrPreview = { version: number; lines: Array<Line & { lineNumber: number; sourceLine: string; issue: string }>;
  skipped: Array<{ lineNumber: number; text: string; reason: string }>; sourceLineCount: number };
const blankLine = (): Line => ({ rawName: '', productId: null, quantity: 0, uom: 'шт' });
const field = 'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-950 disabled:bg-slate-100';

export function CustomerOrders({ products, canEdit, requestJson, onConfirmed, onDemand }: {
  products: Product[]; canEdit: boolean; requestJson: Request; onConfirmed: () => Promise<void>; onDemand: (id: number) => void;
}) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [editor, setEditor] = useState<Order | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<OcrPreview | null>(null);
  useEffect(() => { setPreview(null); }, [editor?.id, editor?.version, editor?.status, dirty]);
  const [requestedId] = useState(() => Number(new URLSearchParams(window.location.search).get('customerOrder')) || 0);
  const requestedOpened = useRef(false);
  const load = useCallback(async () => {
    const data = await requestJson<{ orders: Order[] }>('/api/production/customer-orders'); setOrders(data.orders || []);
  }, [requestJson]);
  useEffect(() => {
    void load().catch(error => toast.error(error.message));
    if (requestedId && !requestedOpened.current) {
      requestedOpened.current = true;
      requestJson<{ order: Order }>(`/api/production/customer-orders/${requestedId}`).then(data => setEditor(data.order)).catch(error => toast.error(error.message));
    }
  }, [load, requestedId, requestJson]);
  const editable = canEdit && editor?.status === 'draft';
  function change(patch: Partial<Order>) { setEditor(current => current ? { ...current, ...patch } : current); setDirty(true); }
  function changeLine(index: number, patch: Partial<Line>) {
    if (editor) change({ lines: editor.lines.map((line, i) => i === index ? { ...line, ...patch } : line) });
  }
  async function open(id: number) {
    setBusy(true);
    try { const data = await requestJson<{ order: Order }>(`/api/production/customer-orders/${id}`); setEditor(data.order); setDirty(false); }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось открыть заказ'); }
    finally { setBusy(false); }
  }
  async function save() {
    if (!editor) return;
    setBusy(true);
    try {
      const data = await requestJson<{ order: Order }>(`/api/production/customer-orders${editor.id ? `/${editor.id}` : ''}`, {
        method: editor.id ? 'PUT' : 'POST', body: JSON.stringify(editor),
      });
      setEditor(data.order); setDirty(false); await load(); toast.success('Черновик клиентского заказа сохранён');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось сохранить заказ'); }
    finally { setBusy(false); }
  }
  async function transition(action: 'confirm' | 'cancel') {
    if (!editor?.id || dirty) return;
    setBusy(true);
    try {
      const data = await requestJson<{ order: Order }>(`/api/production/customer-orders/${editor.id}/${action}`, { method: 'POST', body: JSON.stringify({ version: editor.version }) });
      setEditor(data.order); await load(); if (action === 'confirm') await onConfirmed();
      toast.success(action === 'confirm' ? 'Заказ подтверждён, потребности созданы' : 'Черновик отменён');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось изменить статус'); }
    finally { setBusy(false); }
  }
  async function parseOcr() {
    if (!editor?.id || !editable || dirty) return;
    setBusy(true); setPreview(null);
    try {
      const data = await requestJson<{ preview: OcrPreview }>(`/api/production/customer-orders/${editor.id}/ocr-preview`, {
        method: 'POST', body: JSON.stringify({ version: editor.version }),
      });
      setPreview(data.preview);
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось разобрать OCR'); }
    finally { setBusy(false); }
  }
  return <section aria-label="Клиентские заказы" className="mt-6 space-y-4 rounded-[2rem] border border-slate-200 bg-white p-4 md:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-2xl font-black text-slate-950">Клиентские заказы</h2><p className="mt-1 text-sm text-slate-600">Проверьте строки заказа. Производственные потребности появятся только после подтверждения диспетчером.</p></div>
      {canEdit && <button type="button" disabled={busy || dirty} onClick={() => { setEditor({ number: '', customerName: '', dueDate: '', priority: 'normal', notes: '', status: 'draft', lines: [blankLine()] }); setDirty(true); }} className="rounded-xl bg-blue-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">Новый клиентский заказ</button>}
    </div>
    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{orders.map(order => <button key={order.id} type="button" disabled={busy || dirty} onClick={() => void open(order.id!)} className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 p-3 text-left text-slate-900 disabled:opacity-40">
      <strong className="block break-words">{order.number || `Заказ #${order.id}`} · {order.customerName || 'Клиент не указан'}</strong>
      <span className="text-xs">{order.status === 'confirmed' ? 'Подтверждён' : order.status === 'cancelled' ? 'Отменён' : 'Черновик'} · {order.lines.length} строк · {order.dueDate || 'Без срока'}</span>
      {order.status==='confirmed'&&order.fulfillmentStatus&&<span className="mt-1 block text-xs font-bold">{order.fulfillmentStatus==='shipped'?'Полностью отгружен':order.fulfillmentStatus==='partial'?'Частично отгружен':'Ожидает отгрузки'}</span>}
    </button>)}</div>
    {!orders.length && <p className="text-sm text-slate-500">Клиентских заказов пока нет.</p>}
    {editor && <div className="space-y-4 rounded-2xl bg-slate-50 p-3 text-slate-900">
      <h3 className="font-bold">{editor.id ? `Заказ #${editor.id}` : 'Новый заказ'} · {editor.status === 'draft' ? 'Черновик' : editor.status === 'confirmed' ? 'Подтверждён' : 'Отменён'}</h3>
      {editor.status==='confirmed'&&<p className="text-sm font-bold">{editor.fulfillmentStatus==='shipped'?'Заказ полностью отгружен':editor.fulfillmentStatus==='partial'?'Заказ частично отгружен':'Ожидает отгрузки'}</p>}
      {editor.sourceDocumentId && <div><p className="text-sm font-bold">OCR-документ #{editor.sourceDocumentId}: {editor.sourceDocumentName}</p><pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-white p-3 text-xs">{editor.sourceText}</pre><p className="mt-1 text-xs">Снимок сохранённого OCR-текста. Проверьте предложенные строки, единицы и соответствия перед сохранением.</p>
        {editable && editor.id && <button type="button" disabled={busy || dirty || !editor.sourceText?.trim()} onClick={() => void parseOcr()} className="mt-2 rounded-xl border border-blue-300 bg-white px-3 py-2 text-sm font-bold text-blue-800 disabled:opacity-40">Разобрать строки OCR</button>}
      </div>}
      {editable && preview && <div aria-label="Предложения OCR" className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-3">
        <p className="text-sm font-bold">Предварительный разбор · Позиций: {preview.lines.length} · Строк текста: {preview.sourceLineCount}</p>
        <p className="text-xs">Это предложения. Применение заменит все текущие строки черновика. Затем проверьте их и сохраните заказ.</p>
        {preview.lines.map((line, index) => <div key={index} className="break-words rounded-lg bg-white p-2 text-sm">
          <p>Строка OCR {line.lineNumber}: {line.sourceLine}</p>
          <p>{line.quantity} {line.uom} · {line.productName || 'Не сопоставлено'}</p>
          {line.issue && <p className="font-bold text-amber-900">{line.issue}</p>}
        </div>)}
        {!!preview.skipped.length && <details><summary className="cursor-pointer text-sm font-bold">Не перенесены: {preview.skipped.length} — проверьте вручную</summary>
          <ul className="mt-2 space-y-2 text-xs">{preview.skipped.map(row => <li key={row.lineNumber} className="break-words">{row.lineNumber}. {row.text} — {row.reason}</li>)}</ul>
        </details>}
        <button type="button" disabled={busy || dirty || !preview.lines.length || preview.version !== editor.version} onClick={() => {
          change({ lines: preview.lines.map(line => ({ rawName: line.rawName, productId: line.productId, productName: line.productName, quantity: line.quantity, uom: products.find(product => product.id === line.productId)?.uom || line.uom })) });
          setPreview(null);
        }} className="rounded-xl bg-blue-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">Заменить строки черновика предложениями</button>
      </div>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-xs">Номер заказа<input className={field} disabled={!editable || busy} value={editor.number} onChange={e => change({ number: e.target.value })} maxLength={100} /></label>
        <label className="text-xs">Клиент<input className={field} disabled={!editable || busy} value={editor.customerName} onChange={e => change({ customerName: e.target.value })} maxLength={300} /></label>
        <label className="text-xs">Срок заказа<input className={field} type="date" disabled={!editable || busy} value={editor.dueDate} onChange={e => change({ dueDate: e.target.value })} /></label>
        <label className="text-xs">Приоритет заказа<select className={field} disabled={!editable || busy} value={editor.priority} onChange={e => change({ priority: e.target.value })}>{[['low','Низкий'],['normal','Обычный'],['high','Высокий'],['urgent','Срочный']].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      </div>
      <div className="space-y-3">{editor.lines.map((line, index) => {
        const product = products.find(row => row.id === line.productId);
        const issue = !product || product.status === 'archived' ? 'Сопоставьте строку с изделием' : line.quantity <= 0 ? 'Укажите количество' : line.uom !== product.uom ? `Нужна единица: ${product.uom}` : '';
        return <div key={line.id || `new-${index}`} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <label className="min-w-0 text-xs">Строка {index + 1}: исходное название<input className={field} disabled={!editable || busy} value={line.rawName} onChange={e => changeLine(index, { rawName: e.target.value })} maxLength={500} /></label>
            <label className="min-w-0 text-xs">Изделие строки {index + 1}<select className={field} disabled={!editable || busy} value={line.productId || ''} onChange={e => { const selected = products.find(row => row.id === Number(e.target.value)); changeLine(index, { productId: selected?.id || null, uom: selected?.uom || line.uom, rawName: line.rawName || selected?.name || '' }); }}><option value="">Не сопоставлено</option>{products.map(row => <option key={row.id} value={row.id}>{row.name}{row.article ? ` · ${row.article}` : ''}</option>)}</select></label>
            <label className="text-xs">Количество строки {index + 1}<input className={field} type="number" min="0" step="0.001" disabled={!editable || busy} value={line.quantity} onChange={e => changeLine(index, { quantity: Number(e.target.value) })} /></label>
            <label className="text-xs">Единица строки {index + 1}<input className={field} disabled={!editable || busy} value={line.uom} onChange={e => changeLine(index, { uom: e.target.value })} maxLength={50} /></label>
          </div>
          {editor.status === 'confirmed' && line.productName && <p className="text-xs">Зафиксированное изделие: {line.productName}</p>}
          {editor.status==='confirmed'&&<p className="text-xs">Отгружено: {line.shippedQuantity||0} из {line.quantity} {line.uom}</p>}
          {editable && issue && <p className="text-xs font-bold text-amber-800">{issue}</p>}
          {editable && editor.lines.length > 1 && <button type="button" disabled={busy} onClick={() => change({ lines: editor.lines.filter((_, i) => i !== index) })} className="text-xs font-bold text-rose-700">Удалить строку {index + 1}</button>}
          {line.demandId && <button type="button" disabled={busy} onClick={() => onDemand(line.demandId!)} className="text-sm font-bold text-blue-800">Потребность #{line.demandId} · {line.demandStatus}</button>}
        </div>;
      })}</div>
      <label className="block text-xs">Примечание заказа<textarea className={field} disabled={!editable || busy} value={editor.notes} onChange={e => change({ notes: e.target.value })} maxLength={2000} /></label>
      {editable && <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || editor.lines.length >= 100} onClick={() => change({ lines: [...editor.lines, blankLine()] })} className="rounded-xl border border-blue-300 bg-white px-3 py-2 text-sm font-bold text-blue-800">Добавить строку</button>
        <button type="button" disabled={busy} onClick={() => void save()} className="rounded-xl bg-blue-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">Сохранить черновик</button>
        <button type="button" disabled={busy} onClick={() => { if (editor.id) void open(editor.id); else { setEditor(null); setDirty(false); } }} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-800">Сбросить изменения</button>
        {editor.id && <><button type="button" disabled={busy || dirty} onClick={() => void transition('confirm')} className="rounded-xl bg-emerald-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">Подтвердить и создать потребности</button><button type="button" disabled={busy || dirty} onClick={() => void transition('cancel')} className="rounded-xl border border-rose-300 bg-white px-3 py-2 text-sm font-bold text-rose-800 disabled:opacity-40">Отменить черновик</button></>}
      </div>}
      {editable && dirty && <p className="text-xs text-slate-600">Сохраните изменения перед подтверждением.</p>}
      {editor.status === 'confirmed' && <p className="text-xs">Подтвердил: {editor.confirmedByLabel || 'Пользователь'} · {editor.confirmedAt ? new Date(editor.confirmedAt).toLocaleString('ru-RU') : ''}. Подтверждённые строки зафиксированы; связанные потребности планируются отдельно.</p>}
    </div>}
  </section>;
}
