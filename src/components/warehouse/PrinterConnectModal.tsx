import { localWarehouse } from '@/lib/localWarehouse';
import { QuickPrinterSettings } from './QuickPrinterSettings';
import { printerErrorMessage } from '@/lib/qrExport';
import { useMemo, useState } from 'react';
import { Cable, Check, Download, Loader2, MonitorDown, Printer, Usb, Wifi, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import {
  connectBrowserUsbPrinter,
  getBrowserUsbPrinterName,
  isBrowserUsbPrinterSupported,
  printBrowserUsbTestLabel,
  reconnectKnownBrowserUsbPrinter,
} from '@/lib/browserUsbPrinter';
import {
  connectBrowserSerialPrinter,
  getBrowserSerialPrinterName,
  getBrowserSerialPrinterBaud,
  isBrowserSerialPrinterSupported,
  printSerialTestLabel,
  reconnectKnownSerialPort,
} from '@/lib/browserSerialPrinter';
import {
  connectLocalUsbPrinter,
  checkRawNetworkPrinter,
  LOCAL_PRINTER_NAME_STORAGE_KEY,
  printLocalPrinterImage,
  printRawNetworkTspl,
  RAW_PRINTER_IP_STORAGE_KEY,
  RAW_PRINTER_PORT_STORAGE_KEY,
  renderOpenFactoryTestLabel,
  scanLocalPrinters,
  type LocalPrinter,
  type LocalPrinterDevice,
} from '@/lib/localPrinter';
import { buildTsplLabel } from '@/lib/tsplLabel';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

interface PrinterConnectModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const PrinterConnectModal = (props: PrinterConnectModalProps) => localWarehouse
  ? <QuickPrinterSettings {...props}/> : <LegacyPrinterConnectModal {...props}/>;

const LegacyPrinterConnectModal = ({ open, onOpenChange }: PrinterConnectModalProps) => {
  const [loading, setLoading] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState('');
  const [printers, setPrinters] = useState<LocalPrinter[]>([]);
  const [devices, setDevices] = useState<LocalPrinterDevice[]>([]);
  const [selectedPrinter, setSelectedPrinter] = useState(() => window.localStorage.getItem(LOCAL_PRINTER_NAME_STORAGE_KEY) || '');
  const [agentPlatform, setAgentPlatform] = useState('');
  const [browserUsbPrinter, setBrowserUsbPrinter] = useState(() => getBrowserUsbPrinterName());
  const [serialPrinterName, setSerialPrinterName] = useState(() => getBrowserSerialPrinterName());
  const [rawPrinterIp, setRawPrinterIp] = useState(() => window.localStorage.getItem(RAW_PRINTER_IP_STORAGE_KEY) || '');
  const [rawPrinterPort, setRawPrinterPort] = useState(() => window.localStorage.getItem(RAW_PRINTER_PORT_STORAGE_KEY) || '9100');
  const [rawPrinterOk, setRawPrinterOk] = useState(false);

  const usbDevices = useMemo(() => devices.filter((device) => device.isUsb), [devices]);
  const [browserBlocksLocalAgent, setBrowserBlocksLocalAgent] = useState(false);

  const isDesktop = typeof window !== 'undefined' && (
    window.location.hostname === '127.0.0.1'
    || window.location.hostname === 'localhost'
    || navigator.userAgent.includes('Electron')
  );

  const refresh = async () => {
    setLoading(true);
    setError('');
    try {
      const directName = await reconnectKnownBrowserUsbPrinter().catch(() => null);
      if (directName) setBrowserUsbPrinter(directName);
      const serialName = await reconnectKnownSerialPort().catch(() => null);
      if (serialName) setSerialPrinterName(serialName);
      const data = await scanLocalPrinters();
      setBrowserBlocksLocalAgent(false);
      setPrinters(data.printers);
      setDevices(data.devices);
      setAgentPlatform(data.platform || '');
      const savedPrinter = window.localStorage.getItem(LOCAL_PRINTER_NAME_STORAGE_KEY) || '';
      const saved = data.printers.find((printer) => printer.name === savedPrinter)?.name;
      const defaultPrinter = data.printers.find((printer) => printer.isDefault)?.name;
      const configured = data.printers.find((printer) => printer.name === data.configuredPrinter)?.name;
      const nextPrinter = saved || configured || defaultPrinter || data.printers[0]?.name || '';
      setSelectedPrinter(nextPrinter);
      if (nextPrinter) window.localStorage.setItem(LOCAL_PRINTER_NAME_STORAGE_KEY, nextPrinter);
      if (!data.printers.length && !data.devices.length) {
        setError('Принтеры не найдены. Подключите QR-принтер по USB/Type-C, включите его и нажмите «Сканировать устройства» ещё раз. Если принтер уже подключён, добавьте его в системных настройках печати.');
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Локальный агент печати не найден.';
      setBrowserBlocksLocalAgent(msg.includes('защищённый') || msg.includes('HTTPS') || msg.includes('сертификат'));
      console.error('Printer discovery failed', e);
      setError('Не удалось найти принтер. Используйте обычную печать или проверьте подключение локального агента');
      setPrinters([]);
      setDevices([]);
      setSelectedPrinter('');
      setAgentPlatform('');
    } finally {
      setLoading(false);
    }
  };

  const connectDirectUsb = async () => {
    setLoading(true);
    setError('');
    try {
      const name = await connectBrowserUsbPrinter();
      setBrowserUsbPrinter(name);
      await printBrowserUsbTestLabel();
    } catch (e) {
      console.error('Printer operation failed', e);
      setError(printerErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  const connectDirectSerial = async () => {
    setLoading(true);
    setError('');
    try {
      const name = await connectBrowserSerialPrinter();
      setSerialPrinterName(name);
      await printSerialTestLabel();
    } catch (e) {
      console.error('Printer operation failed', e);
      setError(printerErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  const connectUsb = async (deviceUri: string) => {
    setLoading(true);
    setError('');
    try {
      const name = deviceUri.toLowerCase().includes('urovo') ? 'Urovo_K329' : 'OpenFactory_QR';
      const result = await connectLocalUsbPrinter(deviceUri, name);
      toast.success(`Принтер подключён: ${result.printer}`);
      await refresh();
      await printTest(result.printer);
    } catch (e) {
      console.error('Printer operation failed', e);
      setError(printerErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  const printTest = async (printer = selectedPrinter) => {
    if (browserBlocksLocalAgent) {
      setError('Локальный агент печати не отвечает. Для печати без установки нажмите «Подключить USB напрямую» в Chrome или Edge.');
      return;
    }
    if (!printer && !browserUsbPrinter) {
      toast.error('Выберите системный принтер или подключите USB напрямую');
      return;
    }
    setPrinting(true);
    setError('');
    try {
      if (!printer && browserUsbPrinter) {
        await printBrowserUsbTestLabel();
        return;
      }
      const imageData = renderOpenFactoryTestLabel();
      const result = await printLocalPrinterImage(imageData, 'Open-Factory.ru test', printer, { widthMm: 60, heightMm: 30 });
      window.localStorage.setItem(LOCAL_PRINTER_NAME_STORAGE_KEY, result.printer || printer);
      toast.success(`Тестовая печать отправлена: ${result.printer}`);
    } catch (e) {
      console.error('Printer operation failed', e);
      setError(printerErrorMessage(e));
    } finally {
      setPrinting(false);
    }
  };

  const checkRawPrinter = async () => {
    const ip = rawPrinterIp.trim();
    const port = Number(rawPrinterPort || 9100);
    if (!ip) {
      toast.error('Enter printer IP');
      return;
    }
    setLoading(true);
    setError('');
    setRawPrinterOk(false);
    try {
      const result = await checkRawNetworkPrinter(ip, Number.isFinite(port) ? port : 9100);
      window.localStorage.setItem(RAW_PRINTER_IP_STORAGE_KEY, result.ip);
      window.localStorage.setItem(RAW_PRINTER_PORT_STORAGE_KEY, String(result.port));
      setRawPrinterIp(result.ip);
      setRawPrinterPort(String(result.port));
      setRawPrinterOk(true);
      toast.success(`RAW printer reachable: ${result.ip}:${result.port}`);
    } catch (e) {
      console.error('Printer operation failed', e);
      setError(printerErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  const printRawTest = async () => {
    const ip = rawPrinterIp.trim();
    const port = Number(rawPrinterPort || 9100);
    if (!ip) {
      toast.error('Enter printer IP');
      return;
    }
    setPrinting(true);
    setError('');
    try {
      const command = buildTsplLabel({
        title: 'Open-Factory.ru',
        subtitle: 'RAW 9100 TEST',
        qrValue: 'https://open-factory.ru',
        footer: 'Wi-Fi RAW 9100',
      });
      const result = await printRawNetworkTspl(ip, command, 'Open-Factory RAW test', Number.isFinite(port) ? port : 9100);
      window.localStorage.setItem(RAW_PRINTER_IP_STORAGE_KEY, ip);
      window.localStorage.setItem(RAW_PRINTER_PORT_STORAGE_KEY, String(Number.isFinite(port) ? port : 9100));
      setRawPrinterOk(true);
      toast.success(`RAW test sent: ${result.printer}`);
    } catch (e) {
      console.error('Printer operation failed', e);
      setError(printerErrorMessage(e));
    } finally {
      setPrinting(false);
    }
  };

  const printRawPlainTextTest = async () => {
    const ip = rawPrinterIp.trim();
    const port = Number(rawPrinterPort || 9100);
    if (!ip) {
      toast.error('Enter printer IP');
      return;
    }
    setPrinting(true);
    setError('');
    try {
      const command = [
        'Open-Factory RAW 9100 smoke test',
        `Printer: ${ip}:${Number.isFinite(port) ? port : 9100}`,
        new Date().toLocaleString(),
        '',
        '\f',
      ].join('\r\n');
      const result = await printRawNetworkTspl(ip, command, 'Open-Factory RAW text test', Number.isFinite(port) ? port : 9100);
      window.localStorage.setItem(RAW_PRINTER_IP_STORAGE_KEY, ip);
      window.localStorage.setItem(RAW_PRINTER_PORT_STORAGE_KEY, String(Number.isFinite(port) ? port : 9100));
      setRawPrinterOk(true);
      toast.success(`RAW text test sent: ${result.printer}`);
    } catch (e) {
      console.error('Printer operation failed', e);
      setError(printerErrorMessage(e));
    } finally {
      setPrinting(false);
    }
  };

  const handleOpenChange = (next: boolean) => {
    onOpenChange(next);
    if (next) {
      if (isDesktop) {
        // В десктопе сразу сканируем
        setTimeout(() => void refresh(), 100);
      } else {
        void refresh();
      }
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="box-border flex max-h-[92vh] w-[calc(100vw-2rem)] max-w-[34rem] flex-col overflow-hidden rounded-2xl border border-white/70 bg-white/95 p-5 text-slate-950 shadow-[0_24px_80px_rgba(15,23,42,0.18)] backdrop-blur-md sm:w-[min(94vw,34rem)]">
        <DialogHeader className="space-y-2">
          <DialogTitle className="flex items-center gap-2 text-base font-extrabold text-slate-950">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-950 text-white">
              <Printer className="h-4 w-4" />
            </span>
            Подключить принтер
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed text-slate-500">
            {isDesktop
              ? 'Выберите системный принтер для печати этикеток.'
              : 'Для стабильной печати установите Open-Factory Print Bridge. Приложение работает в фоне, обновляется автоматически и печатает из любого браузера.'}
          </DialogDescription><p className="text-xs text-slate-600">Обычная печать: этикетка 60×30 мм. Другие размеры доступны в конструкторе этикеток.</p>
        </DialogHeader>

        <div className="min-w-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden pr-1">
          {!isDesktop && (
          <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
            <div className="flex items-start gap-2">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-950 text-white">
                <MonitorDown className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-extrabold text-slate-950">Open-Factory Print Bridge</p>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Рекомендуемый вариант для Windows/macOS/Linux: приложение видит системные принтеры, запускается вместе с компьютером и печатает через системную очередь. На Linux нужен установленный CUPS.
                </p>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2 min-[390px]:grid-cols-2">
              <a
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-center text-xs font-extrabold text-slate-950 hover:bg-slate-100"
                href="/downloads/print-bridge/windows/Open-Factory-Print-Bridge-Setup.exe"
                download
              >
                <Download className="mr-2 h-4 w-4" />
                Скачать Windows
              </a>
              <a
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-center text-xs font-extrabold text-slate-950 hover:bg-slate-100"
                href="/downloads/print-bridge/macos/Open-Factory-Print-Bridge-mac-arm64.dmg"
                download
              >
                <Download className="mr-2 h-4 w-4" />
                macOS Apple
              </a>
              <a
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-center text-xs font-extrabold text-slate-950 hover:bg-slate-100"
                href="/downloads/print-bridge/macos/Open-Factory-Print-Bridge-mac-x64.dmg"
                download
              >
                <Download className="mr-2 h-4 w-4" />
                macOS Intel
              </a>
              <a
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-center text-xs font-extrabold text-slate-950 hover:bg-slate-100"
                href="/downloads/print-bridge/linux/Open-Factory-Print-Bridge-1.0.5-linux-x64.tar.gz"
                download
              >
                <Download className="mr-2 h-4 w-4" />
                Linux x64
              </a>
            </div>
          </div>
          )}

          <div className="rounded-2xl border border-sky-200 bg-sky-50 p-3">
            <div className="flex items-start gap-2">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-600 text-white">
                <Wifi className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-extrabold text-slate-950">Wi-Fi RAW 9100</p>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Network label printer by IP. Browser talks to local Print Bridge, bridge sends TSPL to printer TCP port 9100.
                </p>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-[1fr_5rem] gap-2">
              <input
                value={rawPrinterIp}
                onChange={(event) => {
                  setRawPrinterIp(event.target.value);
                  setRawPrinterOk(false);
                }}
                placeholder="192.168.1.143"
                className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold text-slate-950 outline-none focus:border-sky-500"
              />
              <input
                value={rawPrinterPort}
                onChange={(event) => {
                  setRawPrinterPort(event.target.value);
                  setRawPrinterOk(false);
                }}
                placeholder="9100"
                inputMode="numeric"
                className="min-h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold text-slate-950 outline-none focus:border-sky-500"
              />
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2 min-[390px]:grid-cols-3">
              <Button type="button" variant="outline" className="h-auto min-h-11 rounded-xl border-sky-200 bg-white px-3 py-3 text-xs font-bold" onClick={checkRawPrinter} disabled={loading || !rawPrinterIp.trim()}>
                {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Wifi className="mr-2 h-4 w-4" />}
                Check RAW
              </Button>
              <Button type="button" variant="outline" className="h-auto min-h-11 rounded-xl border-sky-200 bg-white px-3 py-3 text-xs font-bold" onClick={printRawPlainTextTest} disabled={printing || !rawPrinterIp.trim()}>
                {printing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Printer className="mr-2 h-4 w-4" />}
                Text test
              </Button>
              <Button type="button" className="h-auto min-h-11 rounded-xl bg-sky-600 px-3 py-3 text-xs font-bold text-white hover:bg-sky-700" onClick={printRawTest} disabled={printing || !rawPrinterIp.trim()}>
                {printing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Printer className="mr-2 h-4 w-4" />}
                RAW test print
              </Button>
            </div>
            {rawPrinterOk ? (
              <p className="mt-2 text-[11px] font-bold text-sky-700">Saved. QR labels will use this RAW printer first.</p>
            ) : null}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Прямое USB-подключение</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              {browserUsbPrinter
                ? `Подключён браузерный USB-принтер: ${browserUsbPrinter}`
                : isBrowserUsbPrinterSupported()
                  ? 'Нажмите кнопку, выберите Type-C/USB-принтер в системном окне браузера, затем будет напечатана тестовая этикетка.'
                  : 'В этом браузере нет WebUSB. Откройте сайт в Chrome или Edge на этом же компьютере.'}
            </p>
            <Button
              type="button"
              onClick={connectDirectUsb}
              disabled={loading || !isBrowserUsbPrinterSupported()}
              className="mt-3 h-auto min-h-11 w-full whitespace-normal rounded-xl bg-slate-950 px-3 py-3 text-xs font-bold leading-snug text-white disabled:opacity-60"
            >
              {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Usb className="mr-2 h-4 w-4" />}
              {browserUsbPrinter ? 'Переподключить USB напрямую' : 'Подключить USB напрямую'}
            </Button>
          </div>

          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-700">Serial (COM-порт)</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              {serialPrinterName
                ? `Подключён: ${serialPrinterName}`
                : isBrowserSerialPrinterSupported()
                  ? 'Для портативных QR-принтеров без WebUSB. Принтер определяется как COM-порт (CH340/CP210x). Выберите порт в системном окне браузера.'
                  : 'Web Serial не поддерживается в этом браузере. Используйте Chrome или Edge.'}
              {serialPrinterName ? ` (${getBrowserSerialPrinterBaud()} бод)` : ''}
            </p>
            <div className="mt-3 grid grid-cols-1 gap-2 min-[390px]:grid-cols-2">
              <Button
                type="button"
                onClick={connectDirectSerial}
                disabled={loading || !isBrowserSerialPrinterSupported()}
                className="h-auto min-h-11 w-full whitespace-normal rounded-xl bg-emerald-600 px-3 py-3 text-xs font-bold leading-snug text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Cable className="mr-2 h-4 w-4" />}
                {serialPrinterName ? 'Переподключить Serial' : 'Подключить через Serial'}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  const w = window.open('/diagnostic-print.html', '_blank');
                  if (w) w.focus();
                }}
                className="h-auto min-h-11 w-full whitespace-normal rounded-xl border-emerald-200 bg-white px-3 py-3 text-xs font-bold leading-snug text-emerald-800 hover:bg-emerald-100"
              >
                <Printer className="mr-2 h-4 w-4" />
                Расширенная диагностика
              </Button>
            </div>
          </div>

          <Button type="button" onClick={refresh} disabled={loading || browserBlocksLocalAgent} className="h-auto min-h-11 w-full whitespace-normal rounded-xl bg-slate-950 px-3 py-3 text-xs font-bold leading-snug text-white disabled:opacity-60">
            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Printer className="mr-2 h-4 w-4" />}
            {browserBlocksLocalAgent ? 'Системный агент недоступен' : 'Сканировать системные принтеры'}
          </Button>

          {error && (
            <div className="min-w-0 space-y-2 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-3 text-xs leading-relaxed text-amber-900">
              <p>{error}</p>
              {browserBlocksLocalAgent ? (
                <div className="space-y-2 rounded-xl bg-white/70 px-3 py-2 text-[11px] text-amber-950">
                  <p>Установите Print Bridge для стабильной работы из любого браузера. Без установки используйте «Подключить USB напрямую» в Chrome или Edge.</p>
                </div>
              ) : null}
            </div>
          )}

          <div className="space-y-2">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Системные принтеры</p>
            {printers.length ? (
              <div className="space-y-2">
                {printers.map((printer) => (
                  <button
                    key={printer.name}
                    type="button"
                    onClick={() => {
                      setSelectedPrinter(printer.name);
                      window.localStorage.setItem(LOCAL_PRINTER_NAME_STORAGE_KEY, printer.name);
                    }}
                    className={`box-border flex min-h-12 w-full min-w-0 items-center justify-between gap-3 rounded-2xl border px-3 py-2 text-left text-xs transition ${
                      selectedPrinter === printer.name
                        ? 'border-slate-950 bg-slate-950 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                    }`}
                  >
                    <span className="min-w-0 flex-1 overflow-hidden">
                      <span className="block truncate font-bold">{printer.name}</span>
                      <span className={`block truncate text-[10px] ${selectedPrinter === printer.name ? 'text-white/70' : 'text-slate-500'}`}>
                        {printer.isDefault ? 'по умолчанию' : printer.raw || 'готов'}
                      </span>
                    </span>
                    {selectedPrinter === printer.name ? <Check className="h-4 w-4 shrink-0" /> : null}
                  </button>
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-center text-xs text-slate-500">
                {browserBlocksLocalAgent
                  ? 'Список системных принтеров скрыт: браузер не получил ответ от защищённого локального агента.'
                  : isDesktop
                    ? 'Принтеры не найдены. Подключите принтер к компьютеру и нажмите «Сканировать».'
                    : 'Системные принтеры не найдены. Это нормально, если принтер ещё не подключён или не добавлен в систему.'}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">USB-устройства</p>
            {usbDevices.length ? (
              <div className="space-y-2">
                {usbDevices.map((device) => (
                  <div key={device.uri} className="box-border min-w-0 rounded-2xl border border-slate-200 bg-slate-50 p-3">
                    <div className="flex items-start gap-2">
                      <Usb className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-bold text-slate-950">{device.uri}</div>
                        <div className="mt-0.5 truncate text-[10px] text-slate-500">{device.raw}</div>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      className="mt-3 h-auto min-h-10 w-full whitespace-normal rounded-xl border-slate-200 bg-white px-3 py-2 text-xs font-bold leading-snug"
                      onClick={() => connectUsb(device.uri)}
                      disabled={loading || printing}
                    >
                      Подключить и напечатать тест
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-center text-xs text-slate-500">
                {browserBlocksLocalAgent
                  ? 'USB-сканирование недоступно на HTTPS-странице без защищённого локального агента для macOS или Windows.'
                  : isDesktop
                    ? 'USB-принтеры не обнаружены.'
                    : 'USB-принтеры не найдены. Проверьте кабель Type-C/USB, питание принтера и разрешения системы.'}
              </div>
            )}
          </div>

          <div className="grid min-w-0 grid-cols-1 gap-2 min-[390px]:grid-cols-2">
            <Button type="button" variant="outline" className="h-auto min-h-11 rounded-xl border-slate-200 bg-white px-3 py-3 text-xs font-bold" onClick={() => onOpenChange(false)}>
              <XCircle className="mr-2 h-4 w-4" />
              Закрыть
            </Button>
            <Button type="button" className="h-auto min-h-11 whitespace-normal rounded-xl bg-slate-950 px-3 py-3 text-xs font-bold leading-snug text-white" onClick={() => printTest()} disabled={(!selectedPrinter && !browserUsbPrinter) || printing || (browserBlocksLocalAgent && !browserUsbPrinter)}>
              {printing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Printer className="mr-2 h-4 w-4" />}
              Тестовая печать
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
