import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Barcode, CheckSquare2, Database, Filter, Loader2, Printer, RefreshCw, Search, Settings2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { fetchOneCCatalog, normalizeOneCCode, type OneCProduct } from '@/lib/oneC';
import { printBarcodeLabels, type BarcodeLabel } from '@/lib/barcodePrint';
import { useAuthStore } from '@/store/authStore';

type OneCCatalogModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenPrinter: () => void;
};

export const OneCCatalogModal = ({ open, onOpenChange, onOpenPrinter }: OneCCatalogModalProps) => {
  const hasToken = useAuthStore((state) => Boolean(state.token));
  const [products, setProducts] = useState<OneCProduct[]>([]);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [quantityMin, setQuantityMin] = useState('');
  const [quantityMax, setQuantityMax] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [supplier, setSupplier] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await fetchOneCCatalog(useAuthStore.getState().token);
      setEnabled(result.enabled);
      setProducts(result.products.sort((a, b) => a.name.localeCompare(b.name, 'ru')));
      if (result.warning) setError(result.warning);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось получить данные из 1С');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open && hasToken) void load();
  }, [hasToken, load, open]);

  const suppliers = useMemo(() => Array.from(new Set(products.map((product) => product.supplier?.trim()).filter(Boolean) as string[])).sort((a, b) => a.localeCompare(b, 'ru')), [products]);
  const activeFilterCount = [quantityMin, quantityMax, dateFrom, dateTo, supplier].filter(Boolean).length;

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('ru');
    const numericCode = /^\d+$/.test(needle) ? normalizeOneCCode(needle) : null;
    const min = quantityMin === '' ? null : Number(quantityMin);
    const max = quantityMax === '' ? null : Number(quantityMax);
    return products.filter((product) => {
      const matchesCode = numericCode !== null && [product.id, product.code].some(value => normalizeOneCCode(value) === numericCode);
      const matchesText = !needle || matchesCode || [
        ...(numericCode === null ? [product.id, product.code] : []),
        product.article, product.name, product.description, product.supplier, ...(product.barcodes || []).map((barcode) => barcode.value)]
        .some((value) => String(value || '').toLocaleLowerCase('ru').includes(needle));
      const quantity = Number(product.quantity ?? 0);
      const productDate = dateKey(product.date);
      return matchesText
        && (min === null || !Number.isFinite(min) || quantity >= min)
        && (max === null || !Number.isFinite(max) || quantity <= max)
        && (!supplier || product.supplier === supplier)
        && (!dateFrom || Boolean(productDate && productDate >= dateFrom))
        && (!dateTo || Boolean(productDate && productDate <= dateTo));
    });
  }, [dateFrom, dateTo, products, quantityMax, quantityMin, query, supplier]);

  useEffect(() => { setPage(0); }, [query, quantityMin, quantityMax, dateFrom, dateTo, supplier, products]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / 100));
  const currentPage = Math.min(page, pageCount - 1);
  const visibleProducts = filtered.slice(currentPage * 100, (currentPage + 1) * 100);

  const resetFilters = () => {
    setQuantityMin('');
    setQuantityMax('');
    setDateFrom('');
    setDateTo('');
    setSupplier('');
  };

  const allLabels = useMemo(() => products.flatMap(productLabels), [products]);
  const filteredLabels = useMemo(() => visibleProducts.flatMap(productLabels), [filtered, currentPage]);
  const selectedLabels = useMemo(() => allLabels.filter((label) => selected.has(labelKey(label))), [allLabels, selected]);
  const allVisibleSelected = filteredLabels.length > 0 && filteredLabels.every((label) => selected.has(labelKey(label)));

  const toggleLabel = (label: BarcodeLabel) => {
    const key = labelKey(label);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleVisible = () => {
    setSelected((current) => {
      const next = new Set(current);
      filteredLabels.forEach((label) => allVisibleSelected ? next.delete(labelKey(label)) : next.add(labelKey(label)));
      return next;
    });
  };

  const print = async (labels: BarcodeLabel[]) => {
    if (!labels.length) return toast.error('У выбранного товара нет штрихкода');
    setPrinting(true);
    try {
      const target = await printBarcodeLabels(labels);
      toast.success(target === 'browser' ? 'Открыто окно печати' : `Отправлено на печать: ${labels.length}`);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Не удалось напечатать штрихкод');
    } finally {
      setPrinting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[100dvh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 bg-[#f4f7fb] p-0 sm:h-[min(90vh,880px)] sm:w-[min(96vw,1400px)] sm:max-w-[1400px] sm:rounded-2xl sm:border sm:border-slate-200">
        <DialogHeader className="shrink-0 border-b border-slate-200 bg-white px-5 py-5 pr-14 sm:pl-8 sm:pr-14">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex min-w-0 items-start gap-3">
              <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-sky-50 text-sky-600"><Database className="h-5 w-5" /></span>
              <div className="min-w-0">
                <DialogTitle className="text-xl font-semibold tracking-tight text-[#18375b] sm:text-2xl">Номенклатура из 1С</DialogTitle>
                <DialogDescription className="mt-1 text-xs font-medium text-slate-500 sm:text-sm">Остатки и штрихкоды из подключённой учётной системы</DialogDescription>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatPill>{products.length} товаров</StatPill>
              <StatPill accent>{allLabels.length} штрихкодов</StatPill>
            </div>
          </div>
        </DialogHeader>

        <div className="shrink-0 border-b border-slate-200 bg-white px-4 py-4 sm:px-8">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <label className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl border border-slate-200 bg-[#f4f7fb] px-4 py-3 shadow-inner shadow-slate-100 focus-within:border-sky-400 focus-within:bg-white focus-within:ring-4 focus-within:ring-sky-100">
              <Search className="h-5 w-5 shrink-0 text-slate-400" />
              <input value={query} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-sm font-semibold text-slate-900 outline-none placeholder:text-slate-400" placeholder="Название, код, артикул или штрихкод" />
              {query && <span className="text-xs font-semibold text-slate-400">{filtered.length}</span>}
            </label>
            <div className="flex gap-2 overflow-x-auto pb-1 lg:pb-0">
              <Button variant="outline" className={`shrink-0 rounded-lg ${activeFilterCount ? 'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 hover:text-sky-800' : 'border-slate-200 bg-white text-[#24425f] hover:bg-[#edf2f7] hover:text-[#18375b]'}`} onClick={() => setFiltersOpen((value) => !value)}>
                <Filter className="mr-2 h-4 w-4" />Фильтры{activeFilterCount ? ` · ${activeFilterCount}` : ''}
              </Button>
              <Button variant="outline" className="shrink-0 rounded-lg border-slate-200 bg-white text-[#24425f] hover:bg-[#edf2f7] hover:text-[#18375b]" onClick={onOpenPrinter}><Settings2 className="mr-2 h-4 w-4" />Принтер</Button>
              <Button variant="outline" className="shrink-0 rounded-lg border-slate-200 bg-white text-[#24425f] hover:bg-[#edf2f7] hover:text-[#18375b]" onClick={() => void load()} disabled={loading}><RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Обновить</Button>
              <Button className="shrink-0 rounded-xl bg-[#397fc8] text-white hover:bg-[#2465af]" onClick={() => void print(selectedLabels)} disabled={printing || !selectedLabels.length}>
                {printing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Printer className="mr-2 h-4 w-4" />}
                Печать{selectedLabels.length ? ` · ${selectedLabels.length}` : ''}
              </Button>
            </div>
          </div>
          {filtersOpen && (
            <div className="mt-4 grid gap-3 rounded-2xl border border-slate-200 bg-[#f4f7fb] p-4 sm:grid-cols-2 lg:grid-cols-[minmax(150px,1fr)_minmax(150px,1fr)_minmax(170px,1fr)_minmax(170px,1fr)_minmax(220px,1.4fr)_auto]">
              <FilterField label="Количество от"><input type="number" min="0" value={quantityMin} onChange={(event) => setQuantityMin(event.target.value)} placeholder="0" className={filterInputClass} /></FilterField>
              <FilterField label="Количество до"><input type="number" min="0" value={quantityMax} onChange={(event) => setQuantityMax(event.target.value)} placeholder="Без ограничения" className={filterInputClass} /></FilterField>
              <FilterField label="Дата с"><input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} className={filterInputClass} /></FilterField>
              <FilterField label="Дата по"><input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} className={filterInputClass} /></FilterField>
              <FilterField label="Поставщик"><select value={supplier} onChange={(event) => setSupplier(event.target.value)} className={filterInputClass}><option value="">Все поставщики</option>{suppliers.map((name) => <option key={name} value={name}>{name}</option>)}</select></FilterField>
              <Button variant="ghost" className="self-end rounded-xl text-slate-500" onClick={resetFilters} disabled={!activeFilterCount}><X className="mr-2 h-4 w-4" />Сбросить</Button>
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-auto bg-white">
          {loading && !products.length ? <StatePanel icon={<Loader2 className="h-7 w-7 animate-spin" />} title="Загружаем номенклатуру" text="Получаем актуальные данные из 1С…" />
            : !enabled ? <StatePanel icon={<AlertCircle className="h-7 w-7" />} title="Интеграция с 1С выключена" text="Включите её в настройках компании." />
            : error && !products.length ? <StatePanel icon={<AlertCircle className="h-7 w-7" />} title="1С временно недоступна" text={error} action={<Button variant="outline" onClick={() => void load()}>Повторить</Button>} />
            : !filtered.length ? <StatePanel icon={<Search className="h-7 w-7" />} title="Ничего не найдено" text="Измените запрос или обновите данные из 1С." />
            : <>
              <div className="sticky top-0 z-10 hidden grid-cols-[44px_120px_minmax(160px,1.1fr)_minmax(160px,1.5fr)_120px_100px] items-center gap-4 border-b border-slate-200 bg-[#f4f7fb]/95 px-8 py-3 text-xs font-semibold text-slate-500 backdrop-blur lg:grid">
                <input type="checkbox" checked={allVisibleSelected} onChange={toggleVisible} aria-label="Выбрать видимые штрихкоды" className="h-4 w-4 rounded border-slate-300 accent-sky-600" />
                <span>ID</span><span>Наименование</span><span>Штрихкоды</span><span>Остаток</span><span className="text-right">Вес</span>
              </div>
              <div className="hidden lg:block">
                {visibleProducts.map((product) => <DesktopRow key={product.id} product={product} selected={selected} onToggle={toggleLabel} onPrint={print} printing={printing} />)}
              </div>
              <div className="grid gap-3 p-3 sm:grid-cols-2 lg:hidden">
                {visibleProducts.map((product) => <MobileCard key={product.id} product={product} selected={selected} onToggle={toggleLabel} onPrint={print} printing={printing} />)}
              </div>
            </>}
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-3 text-xs font-semibold text-slate-500 sm:px-8">
          <span>Данные из внешней системы 1С</span>
          {pageCount > 1 && <div className="flex items-center gap-3"><Button variant="outline" size="sm" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Назад</Button><span>Страница {currentPage + 1} из {pageCount}</span><Button variant="outline" size="sm" disabled={currentPage + 1 >= pageCount} onClick={() => setPage(currentPage + 1)}>Далее</Button></div>}
          <span>{error && products.length ? error : `Найдено ${filtered.length} из ${products.length} · на странице ${visibleProducts.length}`}</span>
        </footer>
      </DialogContent>
    </Dialog>
  );
};

type RowProps = { product: OneCProduct; selected: Set<string>; onToggle: (label: BarcodeLabel) => void; onPrint: (labels: BarcodeLabel[]) => void; printing: boolean };

const DesktopRow = ({ product, selected, onToggle, onPrint, printing }: RowProps) => {
  const labels = productLabels(product);
  const checked = labels.length > 0 && labels.every((label) => selected.has(labelKey(label)));
  return <div className="grid grid-cols-[44px_120px_minmax(160px,1.1fr)_minmax(160px,1.5fr)_120px_100px] items-center gap-4 border-b border-slate-200 px-8 py-4 transition-colors hover:bg-[#edf4fc]">
    <input type="checkbox" disabled={!labels.length} checked={checked} onChange={() => labels.filter((label) => checked || !selected.has(labelKey(label))).forEach(onToggle)} aria-label={`Выбрать ${product.name}`} className="h-4 w-4 rounded border-slate-300 accent-sky-600" />
    <code className="w-fit max-w-full break-all rounded-md bg-[#edf2f7] px-2 py-1 text-xs font-semibold text-slate-700">{product.id}</code>
    <div className="min-w-0"><p className="truncate text-sm font-semibold text-[#18375b]">{product.name}</p><p className="mt-1 line-clamp-2 text-xs text-slate-500">{product.description || 'Без описания'}</p><ProductMeta product={product} /></div>
    <BarcodeList product={product} selected={selected} onToggle={onToggle} onPrint={onPrint} printing={printing} />
    <div><span className="text-lg font-semibold text-slate-900">{product.quantity ?? '—'}</span>{product.unit && <span className="ml-1 text-xs font-semibold text-slate-400">{product.unit}</span>}</div>
    <span className="text-right text-sm font-semibold text-slate-500">{product.weightKg ? `${product.weightKg} кг` : '—'}</span>
  </div>;
};

const MobileCard = ({ product, selected, onToggle, onPrint, printing }: RowProps) => <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
  <div className="flex items-start justify-between gap-3"><div className="min-w-0"><code className="break-all text-[10px] font-semibold text-sky-700">{product.id}</code><h3 className="mt-1 text-sm font-semibold text-[#18375b]">{product.name}</h3></div><span className="shrink-0 rounded-lg bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">{product.quantity ?? '—'} {product.unit}</span></div>
  {product.description && <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-500">{product.description}</p>}
  <ProductMeta product={product} />
  <div className="mt-3"><BarcodeList product={product} selected={selected} onToggle={onToggle} onPrint={onPrint} printing={printing} /></div>
</article>;

const BarcodeList = ({ product, selected, onToggle, onPrint, printing }: RowProps) => {
  const labels = productLabels(product);
  if (!labels.length) return <span className="text-xs font-semibold text-slate-400">Штрихкоды не указаны</span>;
  return <div className="flex flex-wrap gap-2">{labels.map((label) => {
    const active = selected.has(labelKey(label));
    return <div key={label.value} className={`flex min-w-0 items-center rounded-xl border bg-white shadow-sm ${active ? 'border-sky-400 ring-2 ring-sky-100' : 'border-slate-200'}`}>
      <button type="button" onClick={() => onToggle(label)} className="flex min-w-0 items-center gap-2 px-3 py-2 text-left"><Barcode className="h-4 w-4 shrink-0 text-slate-400" /><code className="truncate text-xs font-semibold text-slate-700">{label.value}</code><span className="text-[9px] font-semibold uppercase text-slate-400">{label.type || 'CODE128'}</span>{active && <CheckSquare2 className="h-4 w-4 shrink-0 text-sky-600" />}</button>
      <button type="button" disabled={printing} onClick={() => void onPrint([label])} className="border-l border-slate-200 p-2.5 text-slate-400 hover:bg-sky-50 hover:text-sky-600" aria-label={`Напечатать ${label.value}`}><Printer className="h-4 w-4" /></button>
    </div>;
  })}</div>;
};

const StatPill = ({ children, accent = false }: { children: React.ReactNode; accent?: boolean }) => <span className={`rounded-full px-3 py-1.5 text-xs font-semibold ${accent ? 'bg-sky-50 text-sky-700' : 'bg-slate-100 text-slate-600'}`}>{children}</span>;
const FilterField = ({ label, children }: { label: string; children: React.ReactNode }) => <label className="min-w-0"><span className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">{label}</span>{children}</label>;
const ProductMeta = ({ product }: { product: OneCProduct }) => product.supplier || product.date ? <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-semibold text-slate-400">{product.supplier && <span>Поставщик: {product.supplier}</span>}{product.date && <span>Дата: {formatOneCDate(product.date)}</span>}</div> : null;
const StatePanel = ({ icon, title, text, action }: { icon: React.ReactNode; title: string; text: string; action?: React.ReactNode }) => <div className="flex h-full min-h-72 flex-col items-center justify-center p-8 text-center text-slate-400"><span className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-white shadow-sm">{icon}</span><h3 className="text-lg font-semibold text-slate-900">{title}</h3><p className="mt-2 max-w-md text-sm">{text}</p>{action && <div className="mt-4">{action}</div>}</div>;

const filterInputClass = 'h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 outline-none transition focus:border-sky-400 focus:ring-4 focus:ring-sky-100';

function dateKey(value?: string) {
  if (!value) return '';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString().slice(0, 10);
}

function formatOneCDate(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat('ru-RU').format(parsed);
}

function productLabels(product: OneCProduct): BarcodeLabel[] {
  return (product.barcodes || []).map((barcode) => ({ value: barcode.value, type: barcode.type, productId: product.id, productName: product.name }));
}
function labelKey(label: BarcodeLabel) { return `${label.productId}\u0000${label.value}`; }
