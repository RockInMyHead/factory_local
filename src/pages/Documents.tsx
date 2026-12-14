import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { ClipboardList, Download, Factory, FileText, Loader2, RefreshCw, Save, Search, Trash2, UploadCloud } from 'lucide-react';
import { toast } from 'sonner';
import { WorkspaceShell } from '@/components/editorial/WorkspaceShell';
import { readableDocumentName } from '@/lib/documentName';
import { canUser, useAuthStore } from '@/store/authStore';
import './Documents.css';

type StoredDocument = {
  id: number;
  name: string;
  mimeType: string;
  sizeBytes: number;
  ocrStatus: 'pending' | 'done' | 'error' | 'skipped';
  ocrError: string;
  ocrText?: string;
  uploadedBy: string;
  createdAt: string;
  updatedAt: string;
};

type ProductionProductOption = {
  id?: number;
  name: string;
  article: string;
  uom: string;
  status: 'draft' | 'active' | 'archived';
};

type ProductionDemandDraft = {
  productId: string;
  title: string;
  customerName: string;
  quantity: string;
  uom: string;
  dueDate: string;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  notes: string;
};

type ProductionDemand = {
  id?: number;
  productName: string;
  title: string;
  quantity: number;
  uom: string;
  dueDate: string;
  status: 'draft' | 'confirmed' | 'planned' | 'done' | 'cancelled';
  priority: 'low' | 'normal' | 'high' | 'urgent';
  updatedAt?: string;
};

const ACCEPTED_TYPES = ['application/pdf', 'image/png', 'image/jpeg'];
const MAX_FILE_BYTES = 10 * 1024 * 1024;

function emptyProductionDemandDraft(): ProductionDemandDraft {
  return {
    productId: '',
    title: '',
    customerName: '',
    quantity: '1',
    uom: 'шт',
    dueDate: '',
    priority: 'normal',
    notes: '',
  };
}

function documentMimeType(file: File) {
  const type = file.type.toLowerCase();
  if (ACCEPTED_TYPES.includes(type)) return type;
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf')) return 'application/pdf';
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
  return '';
}

function formatBytes(value: number) {
  if (!Number.isFinite(value) || value <= 0) return '0 Б';
  if (value < 1024) return `${value} Б`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} КБ`;
  return `${(value / 1024 / 1024).toFixed(1)} МБ`;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('ru-RU');
}

function statusMeta(status: StoredDocument['ocrStatus']) {
  if (status === 'done') return { label: 'OCR готов', className: 'bg-emerald-50 text-emerald-700 ring-emerald-100' };
  if (status === 'pending') return { label: 'OCR идёт', className: 'bg-blue-50 text-blue-700 ring-blue-100' };
  if (status === 'skipped') return { label: 'OCR не настроен', className: 'bg-amber-50 text-amber-700 ring-amber-100' };
  return { label: 'OCR ошибка', className: 'bg-rose-50 text-rose-700 ring-rose-100' };
}

function ocrErrorHint(message: string) {
  if (/HTTP 40[13]|отклонил OCR-запрос|forbidden|unauthorized|credits|balance|доступ|баланс/i.test(message)) {
    return 'OCR-ключ найден, но OpenRouter отказал в запросе. Проверьте, что в OCR-поле сохранён OpenRouter API-ключ, на аккаунте есть credits/баланс и выбрана модель qwen/qwen3.7-flash.';
  }
  if (/JustRouter|OPENROUTER_API_KEY|sk-or|OpenRouter/i.test(message)) {
    return 'Похоже, ключ для OCR не задан. Зайдите в админку → Провайдеры ИИ → OCR OpenRouter ключ, сохраните API-ключ и модель qwen/qwen3.7-flash, затем повторите OCR.';
  }
  return '';
}

function fileToBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      resolve(result.includes(',') ? result.split(',').pop() || '' : result);
    };
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
}

export default function Documents() {
  const token = useAuthStore((state) => state.token);
  const user = useAuthStore((state) => state.user);
  const canViewProduction = canUser(user, 'view_production');
  const canEditProduction = canUser(user, 'edit_production');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [documents, setDocuments] = useState<StoredDocument[]>([]);
  const [selected, setSelected] = useState<StoredDocument | null>(null);
  const [ocrText, setOcrText] = useState('');
  const [search, setSearch] = useState('');
  const [documentTab, setDocumentTab] = useState<'ocr' | 'production'>('ocr');
  const [mobileDetail, setMobileDetail] = useState(false);
  useEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0; }, [documentTab, selected?.id]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [draggingFile, setDraggingFile] = useState(false);
  const [products, setProducts] = useState<ProductionProductOption[]>([]);
  const [demandDraft, setDemandDraft] = useState<ProductionDemandDraft>(() => emptyProductionDemandDraft());
  const [documentDemands, setDocumentDemands] = useState<ProductionDemand[]>([]);
  const dragDepthRef = useRef(0);

  const authHeaders = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token]);

  const requestJson = useCallback(async <T,>(url: string, options: RequestInit = {}) => {
    const response = await fetch(url, {
      ...options,
      headers: {
        ...authHeaders,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
      },
    });
    const data = await response.json().catch(() => ({})) as T & { error?: string };
    if (!response.ok) throw new Error(data.error || 'Ошибка запроса');
    return data;
  }, [authHeaders]);

  const createCustomerOrderFromOcr = async () => {
    if (!selected) return;
    setBusy('customer-order');
    try {
      const existing = await requestJson<{ orders: Array<{ id: number; status: string }> }>(`/api/production/customer-orders?sourceDocumentId=${selected.id}`);
      const active = existing.orders.find(order => order.status !== 'cancelled');
      if (active) { window.location.assign(`/production?customerOrder=${active.id}`); return; }
      const data = await requestJson<{ order: { id: number } }>('/api/production/customer-orders', {
        method: 'POST', body: JSON.stringify({ sourceDocumentId: selected.id, customerName: '', dueDate: '',
          lines: [{ rawName: selected.name, productId: null, quantity: 0, uom: 'шт' }] }),
      });
      window.location.assign(`/production?customerOrder=${data.order.id}`);
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Не удалось создать клиентский заказ'); }
    finally { setBusy(''); }
  };

  const loadDocuments = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError('');
    try {
      const data = await requestJson<{ documents: StoredDocument[] }>('/api/documents');
      setDocuments(data.documents || []);
      setSelected((current) => {
        if (!current) return data.documents?.[0] || null;
        return data.documents?.find((document) => document.id === current.id) || data.documents?.[0] || null;
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось загрузить документы');
    } finally {
      setLoading(false);
    }
  }, [requestJson, token]);

  const loadDocument = useCallback(async (id: number) => {
    const data = await requestJson<{ document: StoredDocument }>(`/api/documents/${id}`);
    setSelected(data.document);
    setOcrText(data.document.ocrText || '');
    return data.document;
  }, [requestJson]);

  const loadProducts = useCallback(async () => {
    if (!token || !canViewProduction) return;
    try {
      const data = await requestJson<{ products: ProductionProductOption[] }>('/api/production/products');
      setProducts(data.products || []);
    } catch {
      setProducts([]);
    }
  }, [requestJson, token, canViewProduction]);

  const loadDocumentDemands = useCallback(async (documentId: number) => {
    if (!token || !canViewProduction) return;
    try {
      const sourceRef = encodeURIComponent(`document:${documentId}`);
      const data = await requestJson<{ demands: ProductionDemand[] }>(`/api/production/demands?sourceType=ocr_order&sourceRef=${sourceRef}`);
      setDocumentDemands(data.demands || []);
    } catch {
      setDocumentDemands([]);
    }
  }, [requestJson, token, canViewProduction]);

  useEffect(() => { void loadDocuments(); }, [loadDocuments]);
  useEffect(() => { void loadProducts(); }, [loadProducts]);

  useEffect(() => {
    if (selected?.id) {
      void loadDocument(selected.id);
      void loadDocumentDemands(selected.id);
    }
  }, [loadDocument, loadDocumentDemands, selected?.id]);

  useEffect(() => {
    if (!selected) {
      setDemandDraft(emptyProductionDemandDraft());
      setDocumentDemands([]);
      return;
    }
    setDemandDraft((current) => ({
      ...emptyProductionDemandDraft(),
      productId: current.productId,
      quantity: current.quantity || '1',
      uom: current.uom || 'шт',
      priority: current.priority || 'normal',
      title: `Потребность по документу ${readableDocumentName(selected.name)}`,
      notes: selected.ocrText ? `Создано из OCR-документа #${selected.id}.\n\nФрагмент OCR:\n${selected.ocrText.slice(0, 1500)}` : `Создано из OCR-документа #${selected.id}.`,
    }));
  }, [selected]);

  const filteredDocuments = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return documents;
    return documents.filter((document) => (
      readableDocumentName(document.name).toLowerCase().includes(query) ||
      document.name.toLowerCase().includes(query) ||
      document.uploadedBy.toLowerCase().includes(query) ||
      (document.ocrText || '').toLowerCase().includes(query)
    ));
  }, [documents, search]);

  const uploadFile = async (file: File) => {
    const mimeType = documentMimeType(file);
    if (!mimeType) {
      toast.error('Поддерживаются только PDF, PNG и JPEG');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      toast.error('Файл слишком большой. Максимум 10 МБ.');
      return;
    }
    setBusy('upload');
    setError('');
    try {
      const base64 = await fileToBase64(file);
      const data = await requestJson<{ document: StoredDocument }>('/api/documents', {
        method: 'POST',
        body: JSON.stringify({ name: readableDocumentName(file.name), type: mimeType, size: file.size, base64 }),
      });
      if (data.document.ocrStatus === 'done') toast.success('Документ загружен и распознан');
      else if (data.document.ocrStatus === 'error') toast.error(data.document.ocrError || 'Документ загружен, но OCR не сработал');
      else toast.success('Документ загружен');
      await loadDocuments();
      await loadDocument(data.document.id);
      setMobileDetail(true);
      setDocumentTab('ocr');
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Не удалось загрузить документ';
      setError(message);
      toast.error(message);
    } finally {
      setBusy('');
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const saveOcrText = async () => {
    if (!selected) return;
    setBusy('save');
    try {
      const data = await requestJson<{ document: StoredDocument }>(`/api/documents/${selected.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ocrText }),
      });
      setSelected(data.document);
      setOcrText(data.document.ocrText || '');
      await loadDocuments();
      toast.success('Результат OCR сохранён');
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Не удалось сохранить OCR');
    } finally {
      setBusy('');
    }
  };

  const rerunOcr = async () => {
    if (!selected) return;
    setBusy('ocr');
    try {
      const data = await requestJson<{ document: StoredDocument }>(`/api/documents/${selected.id}/ocr`, { method: 'POST' });
      setSelected(data.document);
      setOcrText(data.document.ocrText || '');
      await loadDocuments();
      if (data.document.ocrStatus === 'done') {
        toast.success('OCR обновлён');
      } else {
        toast.error(data.document.ocrError || 'OCR не смог распознать документ');
      }
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Не удалось запустить OCR');
    } finally {
      setBusy('');
    }
  };

  const downloadDocument = async () => {
    if (!selected || !token) return;
    setBusy('download');
    try {
      const response = await fetch(`/api/documents/${selected.id}/download`, { headers: authHeaders });
      if (!response.ok) {
        const data = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(data.error || 'Не удалось скачать документ');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = readableDocumentName(selected.name);
      link.click();
      URL.revokeObjectURL(url);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Не удалось скачать документ');
    } finally {
      setBusy('');
    }
  };

  const deleteDocument = async () => {
    if (!selected) return;
    if (!window.confirm(`Удалить документ «${readableDocumentName(selected.name)}»?`)) return;
    setBusy('delete');
    try {
      await requestJson(`/api/documents/${selected.id}`, { method: 'DELETE' });
      setSelected(null);
      setOcrText('');
      await loadDocuments();
      toast.success('Документ удалён');
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Не удалось удалить документ');
    } finally {
      setBusy('');
    }
  };

  const createProductionDemandFromDocument = async () => {
    if (!selected) return;
    const productId = Number(demandDraft.productId);
    if (!Number.isSafeInteger(productId) || productId <= 0) {
      toast.error('Выберите изделие для производственной потребности');
      return;
    }
    const quantity = Number(String(demandDraft.quantity || '').replace(',', '.'));
    if (!Number.isFinite(quantity) || quantity <= 0) {
      toast.error('Количество должно быть больше нуля');
      return;
    }
    setBusy('demand');
    try {
      const product = products.find((item) => item.id === productId);
      await requestJson('/api/production/demands', {
        method: 'POST',
        body: JSON.stringify({
          productId,
          title: demandDraft.title.trim() || `Потребность по документу ${readableDocumentName(selected.name)}`,
          customerName: demandDraft.customerName.trim(),
          quantity,
          uom: demandDraft.uom.trim() || product?.uom || 'шт',
          dueDate: demandDraft.dueDate,
          priority: demandDraft.priority,
          status: 'confirmed',
          sourceType: 'ocr_order',
          sourceRef: `document:${selected.id}`,
          notes: demandDraft.notes.trim(),
        }),
      });
      await loadDocumentDemands(selected.id);
      toast.success('Production Demand создана из OCR-документа');
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Не удалось создать потребность');
    } finally {
      setBusy('');
    }
  };

  const resetDragState = () => {
    dragDepthRef.current = 0;
    setDraggingFile(false);
  };

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    if (event.dataTransfer.types.includes('Files')) setDraggingFile(true);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
    if (event.dataTransfer.types.includes('Files')) setDraggingFile(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDraggingFile(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const files = Array.from(event.dataTransfer.files || []);
    resetDragState();
    if (!files.length) return;
    if (busy) {
      toast.error('Дождитесь завершения текущей загрузки');
      return;
    }
    if (files.length > 1) toast.info('Загружу первый файл из перетаскивания');
    void uploadFile(files[0]);
  };

  return (
    <WorkspaceShell
      tag="DOCUMENT OCR"
      title="Документы склада"
      intro="Файлы, распознанный текст и передача в производство"
      size="full"
      workspace
    >
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,image/png,image/jpeg"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void uploadFile(file);
        }}
      />
      <div
        className={`documents-workspace ${mobileDetail ? 'documents-workspace--detail' : ''} ${
          draggingFile ? 'bg-blue-500/5 ring-4 ring-blue-500/15' : ''
        }`}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {draggingFile ? (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-[2.25rem] border-4 border-dashed border-blue-400 bg-blue-50/85 p-6 text-center shadow-[0_24px_70px_rgba(37,99,235,0.18)] backdrop-blur-sm">
            <div className="rounded-[2rem] bg-white/90 px-8 py-7 shadow-[0_18px_40px_rgba(15,23,42,0.12)]">
              <UploadCloud className="mx-auto h-12 w-12 text-blue-600" />
              <p className="mt-4 text-2xl font-black tracking-[-0.04em] text-slate-950">Отпустите документ сюда</p>
              <p className="mt-2 text-sm font-bold text-slate-500">PDF, PNG или JPEG до 10 МБ — сразу сохраню и запущу OCR.</p>
            </div>
          </div>
        ) : null}
        <section className="documents-library" aria-label="Хранилище документов">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.24em] text-slate-400">Хранилище · {documents.length}</p>
              <h2 className="mt-1 text-2xl font-black tracking-[-0.04em] text-slate-950">Документы</h2>
            </div>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={Boolean(busy)}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-blue-600 px-4 text-sm font-black text-white shadow-[0_12px_28px_rgba(37,99,235,0.22)] transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy === 'upload' ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
              Загрузить документ
            </button>
          </div>

          <label className="relative mt-5 block">
            <Search className="pointer-events-none absolute left-4 top-3.5 h-4 w-4 text-slate-400" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Поиск по названию или автору"
              className="min-h-12 w-full rounded-2xl border border-slate-200 bg-white pl-11 pr-4 text-sm font-semibold outline-none transition focus:border-blue-400"
            />
          </label>

          {error ? <div className="mt-4 rounded-2xl bg-rose-50 px-4 py-3 text-sm font-bold text-rose-700">{error}</div> : null}

          <div className="documents-list" aria-label="Список документов">
            {loading ? (
              <div className="rounded-3xl border border-slate-100 bg-white p-6 text-center text-sm font-bold text-slate-500">
                Загружаю документы...
              </div>
            ) : filteredDocuments.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-slate-200 bg-white/70 p-8 text-center">
                <FileText className="mx-auto h-10 w-10 text-slate-300" />
                <p className="mt-3 text-sm font-black text-slate-700">Документов пока нет</p>
                <p className="mt-1 text-xs font-semibold text-slate-400">Загрузите PDF/PNG/JPEG, и OCR появится здесь.</p>
              </div>
            ) : filteredDocuments.map((document) => {
              const meta = statusMeta(document.ocrStatus);
              const active = selected?.id === document.id;
              return (
                <button
                  key={document.id}
                  type="button"
                  onClick={() => { if (selected?.id !== document.id) void loadDocument(document.id); setMobileDetail(true); }}
                  aria-pressed={active}
                  className={`w-full min-w-0 overflow-hidden rounded-3xl border p-4 text-left transition ${
                    active
                      ? 'border-blue-200 bg-blue-50 shadow-[0_14px_32px_rgba(37,99,235,0.12)]'
                      : 'border-slate-100 bg-white hover:border-blue-100 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-100 text-blue-600">
                      <FileText className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-black text-slate-950" title={readableDocumentName(document.name)}>{readableDocumentName(document.name)}</p>
                      <p className="mt-1 text-xs font-semibold text-slate-500">{formatBytes(document.sizeBytes)} · {formatDate(document.createdAt)}</p>
                      <span className={`mt-3 inline-flex rounded-full px-2.5 py-1 text-[11px] font-black ring-1 ${meta.className}`}>{meta.label}</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        <section className="documents-detail" aria-label="Выбранный документ">
          {selected ? (
            <>
              <div className="documents-detail__header">
                <button type="button" className="documents-back" onClick={() => setMobileDetail(false)}>← Все документы</button>
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-[0.24em] text-slate-400">Результат OCR</p>
                  <h2 className="mt-1 truncate text-2xl font-black tracking-[-0.04em] text-slate-950" title={readableDocumentName(selected.name)}>{readableDocumentName(selected.name)}</h2>
                  <p className="mt-2 text-sm font-semibold text-slate-500">
                    {selected.uploadedBy ? `Загрузил: ${selected.uploadedBy} · ` : ''}
                    {formatBytes(selected.sizeBytes)} · {formatDate(selected.updatedAt)}
                  </p>
                </div>
              </div>
              <div className="documents-toolbar">
                <nav aria-label="Разделы документа">
                  <button type="button" aria-current={documentTab === 'ocr' ? 'page' : undefined} onClick={() => setDocumentTab('ocr')}>Текст OCR</button>
                  {canViewProduction && <button type="button" aria-current={documentTab === 'production' ? 'page' : undefined} onClick={() => setDocumentTab('production')}>В производство{documentDemands.length ? ` · ${documentDemands.length}` : ''}</button>}
                </nav>
                {documentTab === 'ocr' && <button type="button" className="documents-save" onClick={() => void saveOcrText()} disabled={Boolean(busy)}><Save size={16} />Сохранить OCR</button>}
                {documentTab === 'production' && canEditProduction && <button type="button" className="documents-save" onClick={() => void createProductionDemandFromDocument()} disabled={Boolean(busy)}>{busy === 'demand' ? <Loader2 size={16} className="animate-spin" /> : <ClipboardList size={16} />}Создать потребность</button>}
              </div>
              <div className="documents-body" ref={bodyRef}>
              <div className="documents-ocr-panel" hidden={documentTab !== 'ocr'}>
                  {selected.ocrError ? (
                    <div className="mt-2 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
                      <p className="uppercase tracking-[0.14em] text-amber-600">Ошибка OCR</p>
                      <p className="mt-1 break-words">{selected.ocrError}</p>
                      {ocrErrorHint(selected.ocrError) ? <p className="mt-2 rounded-xl bg-white/70 px-3 py-2 text-amber-900">{ocrErrorHint(selected.ocrError)}</p> : null}
                    </div>
                  ) : null}
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => void downloadDocument()} disabled={Boolean(busy)} className="inline-flex min-h-10 items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 text-xs font-black text-slate-700 transition hover:border-blue-200 hover:text-blue-700 disabled:opacity-60">
                    <Download className="h-4 w-4" /> Скачать
                  </button>
                  <button type="button" onClick={() => void rerunOcr()} disabled={Boolean(busy)} className="inline-flex min-h-10 items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 text-xs font-black text-slate-700 transition hover:border-blue-200 hover:text-blue-700 disabled:opacity-60">
                    {busy === 'ocr' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} OCR заново
                  </button>
                  <button type="button" onClick={() => void deleteDocument()} disabled={Boolean(busy)} className="inline-flex min-h-10 items-center gap-2 rounded-2xl border border-rose-100 bg-rose-50 px-3 text-xs font-black text-rose-700 transition hover:bg-rose-100 disabled:opacity-60">
                    <Trash2 className="h-4 w-4" /> Удалить
                  </button>
                </div>
              <textarea aria-label="Распознанный текст" value={ocrText} onChange={event => setOcrText(event.target.value)} spellCheck={false} placeholder="Здесь появится распознанный текст документа…" className="documents-ocr-text" />
              <p className="documents-character-count">{ocrText.length.toLocaleString('ru-RU')} символов{ocrText !== (selected.ocrText || '') ? ' · Есть несохранённые изменения' : ''}</p>
              </div>
              {canViewProduction && <div hidden={documentTab !== 'production'} className="documents-production">
                {canEditProduction && <button type="button" onClick={() => void createCustomerOrderFromOcr()} disabled={Boolean(busy) || !selected.ocrText?.trim() || ocrText !== (selected.ocrText || '')} title="Перед созданием заказа сохраните изменения OCR-текста" className="documents-customer-order">Клиентский заказ из OCR ↗</button>}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="mt-1 text-lg font-black text-slate-950">Создать потребность</h3>
                    <p className="mt-1 text-xs font-semibold leading-5 text-slate-500">
                      OCR только подсказывает текст. Потребность создаётся вручную после проверки изделия, количества и срока.
                    </p>
                  </div>
                  <a href="/production" className="inline-flex min-h-10 items-center gap-2 rounded-2xl bg-white px-3 text-xs font-black text-violet-700 ring-1 ring-violet-100 transition hover:bg-violet-100">
                    <Factory className="h-4 w-4" /> Производство
                  </a>
                </div>
                <div className="mt-4 grid gap-3 lg:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Изделие</span>
                    <select
                      value={demandDraft.productId}
                      onChange={(event) => {
                        const product = products.find((item) => String(item.id || '') === event.target.value);
                        setDemandDraft((current) => ({ ...current, productId: event.target.value, uom: product?.uom || current.uom }));
                      }}
                      className="min-h-11 w-full rounded-2xl border border-violet-100 bg-white px-3 text-sm font-bold text-slate-800 outline-none transition focus:border-violet-300"
                    >
                      <option value="">Выберите производственную карточку</option>
                      {products.map((product) => (
                        <option key={product.id} value={product.id}>
                          {product.name}{product.article ? ` · ${product.article}` : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Название потребности</span>
                    <input
                      value={demandDraft.title}
                      onChange={(event) => setDemandDraft((current) => ({ ...current, title: event.target.value }))}
                      className="min-h-11 w-full rounded-2xl border border-violet-100 bg-white px-3 text-sm font-bold text-slate-800 outline-none transition focus:border-violet-300"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Клиент</span>
                    <input
                      value={demandDraft.customerName}
                      onChange={(event) => setDemandDraft((current) => ({ ...current, customerName: event.target.value }))}
                      placeholder="Заказчик из документа"
                      className="min-h-11 w-full rounded-2xl border border-violet-100 bg-white px-3 text-sm font-bold text-slate-800 outline-none transition focus:border-violet-300"
                    />
                  </label>
                  <div className="grid grid-cols-[1fr_0.75fr] gap-3">
                    <label className="block">
                      <span className="mb-1 block text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Количество</span>
                      <input
                        value={demandDraft.quantity}
                        onChange={(event) => setDemandDraft((current) => ({ ...current, quantity: event.target.value }))}
                        inputMode="decimal"
                        className="min-h-11 w-full rounded-2xl border border-violet-100 bg-white px-3 text-sm font-bold text-slate-800 outline-none transition focus:border-violet-300"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Ед.</span>
                      <input
                        value={demandDraft.uom}
                        onChange={(event) => setDemandDraft((current) => ({ ...current, uom: event.target.value }))}
                        className="min-h-11 w-full rounded-2xl border border-violet-100 bg-white px-3 text-sm font-bold text-slate-800 outline-none transition focus:border-violet-300"
                      />
                    </label>
                  </div>
                  <label className="block">
                    <span className="mb-1 block text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Срок</span>
                    <input
                      type="date"
                      value={demandDraft.dueDate}
                      onChange={(event) => setDemandDraft((current) => ({ ...current, dueDate: event.target.value }))}
                      className="min-h-11 w-full rounded-2xl border border-violet-100 bg-white px-3 text-sm font-bold text-slate-800 outline-none transition focus:border-violet-300"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Приоритет</span>
                    <select
                      value={demandDraft.priority}
                      onChange={(event) => setDemandDraft((current) => ({ ...current, priority: event.target.value as ProductionDemandDraft['priority'] }))}
                      className="min-h-11 w-full rounded-2xl border border-violet-100 bg-white px-3 text-sm font-bold text-slate-800 outline-none transition focus:border-violet-300"
                    >
                      <option value="low">Низкий</option>
                      <option value="normal">Обычный</option>
                      <option value="high">Высокий</option>
                      <option value="urgent">Срочно</option>
                    </select>
                  </label>
                </div>
                <label className="mt-3 block">
                  <span className="mb-1 block text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">Комментарий</span>
                  <textarea
                    value={demandDraft.notes}
                    onChange={(event) => setDemandDraft((current) => ({ ...current, notes: event.target.value }))}
                    className="min-h-24 w-full resize-y rounded-2xl border border-violet-100 bg-white px-3 py-3 text-sm font-semibold leading-5 text-slate-700 outline-none transition focus:border-violet-300"
                  />
                </label>
                {documentDemands.length > 0 ? (
                  <div className="mt-4 rounded-2xl border border-violet-100 bg-white/75 p-3">
                    <p className="text-[10px] font-black uppercase tracking-[0.18em] text-violet-400">Уже создано из этого документа</p>
                    <div className="mt-2 space-y-2">
                      {documentDemands.map((demand) => (
                        <a
                          key={demand.id}
                          href="/production"
                          className="block rounded-xl bg-violet-50 px-3 py-2 text-xs font-bold text-slate-600 transition hover:bg-violet-100"
                        >
                          <span className="block text-sm font-black text-slate-950">#{demand.id} · {demand.title}</span>
                          <span className="mt-1 block">
                            {demand.productName || 'Изделие не выбрано'} · {demand.quantity} {demand.uom} · {demand.status}
                            {demand.dueDate ? ` · срок ${demand.dueDate}` : ''}
                          </span>
                        </a>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>}

              </div>
            </>
          ) : (
            <div className="documents-empty">
              <FileText className="h-12 w-12 text-slate-300" />
              <p className="mt-4 text-lg font-black text-slate-800">Выберите или загрузите документ</p>
              <p className="mt-2 max-w-sm text-sm font-semibold leading-6 text-slate-500">После загрузки OCR прочитает документ, а результат останется доступен на этой странице.</p>
            </div>
          )}
        </section>
      </div>
    </WorkspaceShell>
  );
}

