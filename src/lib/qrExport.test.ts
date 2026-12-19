import { afterEach,describe,expect,it,vi } from 'vitest';
import { printQrSvgDirect } from './qrExport';
import { printerErrorMessage } from './printerErrors';
import { printRawNetworkTspl, RAW_PRINTER_IP_STORAGE_KEY, RAW_PRINTER_PORT_STORAGE_KEY } from './localPrinter';

// These cases exercise the legacy print bridge. Local discovery has a separate suite.
vi.mock('./localWarehouse', () => ({ localWarehouse: false }));
vi.mock('./localPrinter', async (importOriginal) => ({
  ...await importOriginal<typeof import('./localPrinter')>(),
  printRawNetworkTspl: vi.fn(),
}));
vi.mock('@/lib/product',()=>({trackProduct:vi.fn()}));
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
describe('QR browser print',()=>{it('uses a 60x30 mm print window without requesting USB',async()=>{const container=document.createElement('div');container.innerHTML='<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h10v10z"/></svg>';const requestDevice=vi.fn(),write=vi.fn(),print=vi.fn();vi.stubGlobal('navigator',{usb:{requestDevice}});vi.spyOn(window,'open').mockReturnValue({document:{write,close:vi.fn()},addEventListener:vi.fn(),focus:vi.fn(),print} as unknown as Window);expect(await printQrSvgDirect(container,'Тестовый товар','http://localhost/public/item/test')).toBe(true);expect(print).toHaveBeenCalledTimes(1);expect(requestDevice).not.toHaveBeenCalled();expect(write.mock.calls[0][0]).toContain('size:60mm 30mm');});it('maps cancellation and unsupported browsers to Russian without system error text',()=>{vi.stubGlobal('navigator',{usb:{}});expect(printerErrorMessage(new DOMException('No device selected','NotFoundError'))).toBe('Принтер не выбран. Скачайте этикетку или выберите принтер');expect(printerErrorMessage(new Error('raw technical error'))).toBe('Не удалось напечатать. Скачайте этикетку и распечатайте её');vi.stubGlobal('navigator',{});expect(printerErrorMessage(new Error('USB'))).toContain('Ваш браузер не поддерживает печать по USB');});});

describe('configured network label printer', () => {
  afterEach(() => {
    window.localStorage.removeItem(RAW_PRINTER_IP_STORAGE_KEY);
    window.localStorage.removeItem(RAW_PRINTER_PORT_STORAGE_KEY);
    vi.mocked(printRawNetworkTspl).mockReset();
  });

  it.each([true, false])('submits one QR job and reports success=%s without opening a popup', async (success) => {
    const container = document.createElement('div');
    container.innerHTML = '<svg></svg>';
    const value = 'https://open-factory.ru/public/item/test';
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    window.localStorage.setItem(RAW_PRINTER_IP_STORAGE_KEY, '192.0.2.1');
    window.localStorage.setItem(RAW_PRINTER_PORT_STORAGE_KEY, '9101');
    const send = vi.mocked(printRawNetworkTspl);
    if (success) send.mockResolvedValue({ ok: true, printer: 'Network printer' });
    else send.mockRejectedValue(new Error('Printer is offline'));

    expect(await printQrSvgDirect(container, 'Товар', value, 'token')).toBe(success);
    expect(send).toHaveBeenCalledExactlyOnceWith(
      '192.0.2.1',
      expect.stringContaining(value),
      'Товар',
      9101,
    );
    expect(open).not.toHaveBeenCalled();
  });
});
