import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  scanLocalPrinters,
  printLocalPrinterImage,
  checkRawNetworkPrinter,
  printRawNetworkTspl,
  connectLocalUsbPrinter,
  renderOpenFactoryTestLabel,
  RAW_PRINTER_IP_STORAGE_KEY,
  RAW_PRINTER_PORT_STORAGE_KEY,
  LOCAL_PRINTER_NAME_STORAGE_KEY,
  type LocalPrinterScanResult,
  type RawPrinterCheckResult,
} from '@/lib/localPrinter';

describe('localPrinter', () => {
  const mockLocalStorage = (() => {
    let store: Record<string, string> = {};
    return {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => { store[key] = value; },
      removeItem: (key: string) => { delete store[key]; },
      clear: () => { store = {}; },
    };
  })();

  beforeEach(() => {
    mockLocalStorage.clear();
    Object.defineProperty(window, 'localStorage', {
      value: mockLocalStorage,
      writable: true,
    });

    // Сброс fetch-мока перед каждым тестом
    vi.restoreAllMocks();
  });

  function mockFetch(response: Partial<Response>, data: unknown) {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(data),
      ...response,
    } as Response);
  }

  function mockFetchError(message = 'Network error') {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error(message));
  }

  describe('scanLocalPrinters', () => {
    const mockResponse: LocalPrinterScanResult = {
      ok: true,
      platform: 'win32',
      configuredPrinter: 'Zebra GK420t',
      printers: [
        { name: 'Zebra GK420t', raw: 'driver: ZDesigner', isDefault: true },
        { name: 'Brother QL-810W', raw: 'driver: Brother', isDefault: false },
      ],
      devices: [
        { kind: 'usb', uri: 'usb://vid_0a5f/pid_1234', raw: 'USB Printer', isUsb: true },
      ],
    };

    it('должен возвращать список принтеров при успешном ответе', async () => {
      mockFetch({ ok: true }, mockResponse);

      const result = await scanLocalPrinters();
      expect(result.ok).toBe(true);
      expect(result.printers).toHaveLength(2);
      expect(result.printers[0].name).toBe('Zebra GK420t');
      expect(result.devices).toHaveLength(1);
    });

    it('должен выбрасывать ошибку при HTTP-ошибке', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: () => Promise.resolve({ error: 'Server error' }),
      } as Response);

      await expect(scanLocalPrinters()).rejects.toThrow();
    });

    it('должен выбрасывать ошибку при недоступности агента', async () => {
      mockFetchError();

      await expect(scanLocalPrinters()).rejects.toThrow();
    });

    it('должен возвращать пустые массивы при некорректном JSON', async () => {
      // Симулируем ответ, где json() возвращает некорректный объект без полей
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({}),
      } as Response);

      const result = await scanLocalPrinters();
      expect(result.printers).toEqual([]);
      expect(result.devices).toEqual([]);
    });
  });

  describe('printLocalPrinterImage', () => {
    it('должен отправлять base64 PNG на печать', async () => {
      mockFetch({ ok: true }, { ok: true, printer: 'Zebra GK420t', output: 'sent' });

      const result = await printLocalPrinterImage('data:image/png;base64,iVBORw0KGgo=', 'Тестовая этикетка');

      expect(result.printer).toBe('Zebra GK420t');
    });

    it('должен использовать указанный принтер', async () => {
      let capturedBody = '';
      globalThis.fetch = vi.fn().mockImplementation(async (_url, options) => {
        capturedBody = options.body;
        return {
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ok: true, printer: 'Brother QL-810W' }),
        } as Response;
      });

      await printLocalPrinterImage('data:image/png,test', 'Test', 'Brother QL-810W');

      const body = JSON.parse(capturedBody);
      expect(body.printer).toBe('Brother QL-810W');
      expect(body.title).toBe('Test');
      expect(body.imageData).toBe('data:image/png,test');
    });

    it('должен передавать физический размер этикетки агенту', async () => {
      let capturedBody = '';
      globalThis.fetch = vi.fn().mockImplementation(async (_url, options) => {
        capturedBody = options.body;
        return {
          ok: true,
          status: 200,
          json: () => Promise.resolve({ ok: true, printer: 'Stationary printer' }),
        } as Response;
      });

      await printLocalPrinterImage('data:image/png,test', 'Sized label', 'Stationary printer', {
        widthMm: 60,
        heightMm: 30,
      });

      const body = JSON.parse(capturedBody);
      expect(body.paperWidthMm).toBe(60);
      expect(body.paperHeightMm).toBe(30);
    });

    it('должен выбрасывать ошибку при неудачной печати', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: () => Promise.resolve({ error: 'Printer not found' }),
      } as Response);

      await expect(printLocalPrinterImage('data:image/png,test', 'Test')).rejects.toThrow();
    });
  });

  describe('checkRawNetworkPrinter', () => {
    it('должен возвращать успех для достижимого принтера', async () => {
      mockFetch({ ok: true }, { ok: true, reachable: true, ip: '192.168.1.100', port: 9100 });

      const result = await checkRawNetworkPrinter('192.168.1.100');
      expect(result.ok).toBe(true);
      expect(result.reachable).toBe(true);
      expect(result.ip).toBe('192.168.1.100');
    });

    it('должен выбрасывать ошибку для недостижимого принтера', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: () => Promise.resolve({ ok: false, reachable: false, ip: '192.168.1.200', port: 9100, error: 'RAW printer is not reachable' }),
      } as Response);

      await expect(checkRawNetworkPrinter('192.168.1.200')).rejects.toThrow();
    });
  });

  describe('printRawNetworkTspl', () => {
    it('должен отправлять TSPL команду на RAW-принтер', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ ok: true, printer: '192.168.1.100:9100', bytes: 256 }),
      } as Response);

      const result = await printRawNetworkTspl(
        '192.168.1.100',
        'SIZE 60 mm,30 mm\r\nCLS\r\nTEXT 0,0,"3",0,1,1,"TEST"\r\nPRINT 1\r\n',
        'RAW test',
      );

      expect(result.ok).toBe(true);
      expect(result.bytes).toBe(256);

      // Проверяем, что fetch был вызван с правильным URL и телом
      const callArgs = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
      const body = JSON.parse(callArgs[1].body);
      expect(body.ip).toBe('192.168.1.100');
      expect(body.title).toBe('RAW test');
      expect(body.command).toContain('SIZE 60 mm');
    });

    it('должен выбрасывать ошибку при неудачной отправке', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: () => Promise.resolve({ ok: false, error: 'RAW print failed' }),
      } as Response);

      await expect(printRawNetworkTspl('192.168.1.100', 'TSPL data')).rejects.toThrow();
    });
  });

  describe('connectLocalUsbPrinter', () => {
    it('должен подключать USB-принтер', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ printer: 'Urovo_K329' }),
      } as Response);

      const result = await connectLocalUsbPrinter('usb://vid_0a5f/pid_1234');
      expect(result.printer).toBe('Urovo_K329');
    });

    it('должен использовать переданное имя принтера', async () => {
      let capturedBody = '';
      globalThis.fetch = vi.fn().mockImplementation(async (_url, options) => {
        capturedBody = options.body;
        return {
          ok: true,
          status: 200,
          json: () => Promise.resolve({ printer: 'Custom Printer' }),
        } as Response;
      });

      await connectLocalUsbPrinter('usb://test', 'Custom Printer');
      const body = JSON.parse(capturedBody);
      expect(body.printerName).toBe('Custom Printer');
    });
  });

  describe('renderOpenFactoryTestLabel', () => {
    beforeEach(() => {
      // Мок для canvas
      HTMLCanvasElement.prototype.toDataURL = vi.fn().mockReturnValue('data:image/png;base64,mock-test-label');
      HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
        scale: vi.fn(),
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 0,
        font: '',
        textAlign: 'left' as CanvasTextAlign,
        fill: vi.fn(),
        fillRect: vi.fn(),
        fillText: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        closePath: vi.fn(),
        stroke: vi.fn(),
        arcTo: vi.fn(),
        measureText: () => ({ width: 100 }),
        drawImage: vi.fn(),
      } as unknown as CanvasRenderingContext2D);
    });

    it('должен генерировать base64 PNG тестовой этикетки', () => {
      mockLocalStorage.setItem(RAW_PRINTER_IP_STORAGE_KEY, '192.168.1.100');
      mockLocalStorage.setItem(RAW_PRINTER_PORT_STORAGE_KEY, '9100');
      mockLocalStorage.setItem(LOCAL_PRINTER_NAME_STORAGE_KEY, 'Zebra GK420t');

      const result = renderOpenFactoryTestLabel();
      expect(result).toBe('data:image/png;base64,mock-test-label');
    });

    it('должен выбрасывать ошибку если canvas недоступен', () => {
      HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue(null);
      expect(() => renderOpenFactoryTestLabel()).toThrow('Canvas недоступен');
    });
  });
});
