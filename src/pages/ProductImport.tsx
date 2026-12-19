import { localWarehouse } from '@/lib/localWarehouse';
import { WarehouseHeader } from '@/components/warehouse/WarehouseHeader';
import { FileSpreadsheet, UploadCloud, Download, ArrowUpRight, PlugZap } from "lucide-react";
import { SiteFooter } from "@/components/home/SiteChrome";
import "./ProductImport.css";
import { useState } from "react";
import { Link } from "react-router-dom";
import { readSheet as readXlsxFile } from "read-excel-file/browser";
import writeXlsxFile from "write-excel-file/browser";
import { IMPORT_HEADERS, parseCsv, downloadCsv } from "@/lib/importProducts";
import {
  productApi,
  refreshProduct,
  useProductStore,
  showUpsell,
} from "@/lib/product";
import { useWarehouseStore } from "@/store/warehouseStore";
import { useWarehouseSaveStatus } from "@/store/warehouseSaveStatus";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import "@/components/product/product.css";
export default function ProductImport() {
  const [fileName, setFileName] = useState("");
  const [completed, setCompleted] = useState(false);
  const [rows, setRows] = useState<string[][]>([]),
    [mapping, setMapping] = useState<number[]>([0, 1, 2, 3]),
    [duplicate, setDuplicate] = useState("skip"),
    [report, setReport] = useState<{
      ok: number;
      errors: { line: number; reason: string }[];
    } | null>(null),
    [busy, setBusy] = useState(false);
  const status = useProductStore((s) => s.status);
  const template = [IMPORT_HEADERS, ["Тестовый товар", "SKU-001", 1, ""]];
  async function load(file?: File) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toast.error("Размер файла не должен превышать 10 МБ");
      return;
    }
    setReport(null);
    try {
      let values: string[][];
      if (/\.xlsx$/i.test(file.name))
        values = (await readXlsxFile(file)).map((r) =>
          r.map((v) => String(v ?? "")),
        );
      else if (/\.csv$/i.test(file.name)) {
        const bytes = await file.arrayBuffer();
        let text = new TextDecoder("utf-8").decode(bytes);
        if (text.includes("\uFFFD"))
          text = new TextDecoder("windows-1251").decode(bytes);
        values = parseCsv(text.replace(/^\uFEFF/, ""));
      } else throw new Error("Выберите .xlsx или .csv");
      if (values.length > 5001)
        throw new Error("За один раз можно загрузить до 5000 строк");
      setFileName(file.name);
      setCompleted(false);
      setRows(values);
      setMapping(
        IMPORT_HEADERS.map(
          (h) =>
            values[0]?.findIndex(
              (c) => c.trim().toLowerCase() === h.toLowerCase(),
            ) ?? -1,
        ),
      );
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  const payload = () =>
    rows
      .slice(1)
      .map((r, i) => ({
        line: i + 2,
        name: r[mapping[0]] ?? "",
        sku: r[mapping[1]] ?? "",
        quantity: r[mapping[2]] ?? "",
        address: r[mapping[3]] ?? "",
      }));
  async function run(preview: boolean) {
    if (status?.readonly) {
      showUpsell("readonly");
      return;
    }
    if (useWarehouseSaveStatus.getState().dirty) {
      toast.error("Дождитесь сохранения склада перед импортом");
      return;
    }
    setBusy(true);
    try {
      const result = await productApi("warehouse/import", "POST", {
        rows: payload(),
        duplicate,
        preview,
      });
      setReport(result);
      setCompleted(!preview);
      if (!preview) {
        const snapshot = await productApi("warehouse/state");
        useWarehouseStore.getState().applyServerSnapshot(snapshot);
        await refreshProduct();
        toast.success(`Импорт завершён: ${result.ok} товаров`);
        setRows([]);
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="import-site"><WarehouseHeader /><main className="import-page">
      <header className="import-page__heading"><p>OPEN FACTORY / ТОВАРЫ</p><h1>Ваши товары.<br /><span>Уже на складе.</span></h1><p>Загрузите таблицу Excel или CSV, проверьте данные и добавьте товары в склад.</p></header>
      <ol className="import-page__steps" aria-label="Этапы импорта">
        {['Выберите файл', 'Проверьте колонки', 'Добавьте товары'].map((step, i) => <li key={step} className={(completed ? 2 : rows.length ? 1 : 0) === i ? 'active' : ''}><span>{i + 1}</span>{step}</li>)}
      </ol>
      {!localWarehouse && status?.importRemaining != null && <p className="import-page__limit">В пробном периоде доступен импорт ещё {status.importRemaining} товаров. Общий лимит — 100.</p>}
      <section className="import-page__upload-section"><div className="import-page__instructions"><span className="import-page__icon"><FileSpreadsheet size={26} aria-hidden="true" /></span><h2>Подготовьте таблицу</h2><p>Одна строка — одна позиция товара с указанным количеством. Первая строка содержит названия колонок.</p><p>Скачайте шаблон и заполните его своими товарами.</p>
      <div className="flex flex-wrap gap-4 my-4">
        <Button
          onClick={() =>
            void writeXlsxFile(
              template.map((r) =>
                r.map((v) => ({
                  value: v,
                  type: typeof v === "number" ? Number : String,
                })),
              ),
            ).toFile("Товары-шаблон.xlsx")
          }
        >
          <Download size={16} aria-hidden="true" /> Шаблон XLSX
        </Button>
        <Button
          variant="outline"
          onClick={() => downloadCsv(template, "Товары-шаблон.csv")}
        >
          <Download size={16} aria-hidden="true" /> Шаблон CSV
        </Button>
      </div>
      </div><div
        className="import-page__dropzone"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void load(e.dataTransfer.files[0]);
        }}
      >
        <label>
          <UploadCloud size={34} strokeWidth={1.5} aria-hidden="true" /><strong>{fileName || "Выберите файл или перетащите сюда"}</strong><span className="import-page__file-button">{fileName ? "Заменить файл" : "Выбрать файл"}</span>
          <input
            type="file"
            accept=".csv,.xlsx"
            onChange={(e) => void load(e.target.files?.[0])}
          />
        </label>
        <p>XLSX или CSV · до 10 МБ · до 5000 строк</p>
      </div></section>
      <aside className="import-page__address"><strong>Как разместятся товары?</strong><p>Укажите адрес, например: «Стеллаж 1 / ярус 2 / слот 3». Без адреса товар попадёт в первую свободную ячейку. Если ячеек нет — на пол без места.</p></aside>
      {completed && report && <div className="import-page__success" role="status">Импорт завершён: {report.ok} товаров. <Link to="/app">Перейти в склад →</Link></div>}
      {!!rows.length && (
        <>
          <section className="import-page__review"><h2>2. Проверьте колонки</h2><p>Выберите, какая колонка файла соответствует каждому полю. Название и количество обязательны.</p>
          <div className="import-page__mapping">
            {IMPORT_HEADERS.map((header, i) => (
              <label key={header}>
                {header}
                <select
                  value={mapping[i]}
                  onChange={(e) => {
                    setMapping((m) =>
                      m.map((v, j) => (i === j ? Number(e.target.value) : v)),
                    );
                    setReport(null);
                  }}
                >
                  <option value={-1}>Не импортировать</option>
                  {rows[0].map((name, j) => (
                    <option key={j} value={j}>
                      {name || `Колонка ${j + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <label>
            Если артикул уже есть
            <select
              value={duplicate}
              onChange={(e) => {
                setDuplicate(e.target.value);
                setReport(null);
              }}
            >
              <option value="update">Обновить количество</option>
              <option value="skip">Пропустить</option>
              <option value="new">Добавить как новый</option>
            </select>
          </label>
          <h2>Предпросмотр первых строк</h2>
          <div className="import-page__table" tabIndex={0} role="region" aria-label="Предпросмотр товаров">
            <table>
              <thead>
                <tr>
                  {IMPORT_HEADERS.map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(1, 11).map((r, i) => (
                  <tr key={i}>
                    {mapping.map((column, j) => (
                      <td key={j}>{r[column]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="import-page__actions"><Button
            disabled={busy || mapping[0] < 0 || mapping[2] < 0}
            onClick={() => void run(true)}
          >
            Проверить строки
          </Button>
          {report && (
            <>
              <p className="my-4">
                Готово к импорту: {report.ok} товаров. Ошибок:{" "}
                {report.errors.length}
              </p>
              <ul>
                {report.errors.map((e) => (
                  <li key={e.line}>
                    Строка {e.line}: {e.reason}
                  </li>
                ))}
              </ul>
              {!!report.errors.length && (
                <Button
                  variant="outline"
                  onClick={() =>
                    downloadCsv(
                      [
                        ["Строка", "Ошибка"],
                        ...report.errors.map((e) => [e.line, e.reason]),
                      ],
                      "Ошибки-импорта.csv",
                    )
                  }
                >
                  Скачать отчёт об ошибках
                </Button>
              )}
              <Button
                disabled={busy || !report.ok}
                onClick={() => void run(false)}
              >
                Импортировать без ошибочных строк
              </Button>
            </>
          )}
          <Button
            variant="outline"
            onClick={() => {
              setRows([]);
              setReport(null);
            }}
          >
            Отмена
          </Button></div></section>
        </>
      )}
      {!localWarehouse && <section className="import-page__onec"><span className="import-page__icon"><PlugZap size={24} aria-hidden="true" /></span><div>
        <h2>Подключить 1С</h2>
        <p>
          Товары в 1С? Подключите 1С, и номенклатура с остатками подтянутся сами
        </p>
        <p>
          Сейчас читаем номенклатуру и остатки, двусторонний обмен в разработке
        </p>
        </div><Link to="/app/pricing?request=1c">Подключить 1С <ArrowUpRight size={17} aria-hidden="true" /></Link>
      </section>}
    </main><SiteFooter /></div>
  );
}
