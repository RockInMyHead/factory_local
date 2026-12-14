/**
 * Web Serial API печать на портативные термопринетеры (USB CDC ACM / CH340 / CP210x).
 *
 * Многие портативные термопринетеры для QR-кодов не имеют OUT endpoint в WebUSB,
 * но определяются как USB-serial (COM-порт) через чипы CH340 или CP210x.
 * Этот модуль реализует печать через Web Serial API — браузерный доступ к COM-портам.
 *
 * Поддерживаемые языки команд:
 * - TSPL (TSC, Xprinter и большинство термопринетеров)
 * - CPCL (Zebra)
 * - ZPL (Zebra)
 * - ESC/POS (термопринетеры с поддержкой ESC/POS)
 *
 * Поддерживаемые браузеры: Chrome, Edge (все десктопные версии).
 * Firefox и Safari НЕ поддерживают Web Serial API.
 */

import { toast } from 'sonner';
import { buildTsplLabel } from '@/lib/tsplLabel';

// --- Типы ---

type SerialPrinterConnection = {
  port: SerialPort;
  writer: WritableStreamDefaultWriter;
  baudRate: number;
  label: string;
};

// --- Состояние ---

let activeConnection: SerialPrinterConnection | null = null;

// --- Поддержка ---

export function isBrowserSerialPrinterSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export function getBrowserSerialPrinterName(): string {
  return activeConnection?.label || '';
}

export function getBrowserSerialPrinterBaud(): number {
  return activeConnection?.baudRate || 0;
}

// --- Подключение ---

const BAUD_RATES = [115200, 57600, 38400, 19200, 9600];

export async function connectBrowserSerialPrinter(): Promise<string> {
  if (!isBrowserSerialPrinterSupported()) {
    throw new Error(
      'Этот браузер не поддерживает Web Serial API. Используйте Chrome или Edge на Windows/macOS/Linux.',
    );
  }

  // Закрываем предыдущее соединение
  await disconnectBrowserSerialPrinter();

  const port = await navigator.serial.requestPort();
  const name = await tryOpenSerialPort(port);

  return name;
}

/**
 * Попытка автоматически восстановить соединение с ранее разрешённым портом.
 */
export async function reconnectKnownSerialPort(): Promise<string | null> {
  if (!isBrowserSerialPrinterSupported()) return null;

  const ports = await navigator.serial.getPorts();
  if (ports.length === 0) return null;

  const port = ports[0];

  try {
    const name = await tryOpenSerialPort(port);
    return name;
  } catch {
    // Если не получилось — пользователь выберет порт заново
    return null;
  }
}

async function tryOpenSerialPort(port: SerialPort): Promise<string> {
  for (const baud of BAUD_RATES) {
    try {
      await port.open({
        baudRate: baud,
        dataBits: 8,
        stopBits: 1,
        parity: 'none',
        flowControl: 'none',
      });

      const writer = port.writable.getWriter();
      const info = port.getInfo();
      const label =
        `Serial (${baud} baud)` +
        (info.usbVendorId ? ` USB:0x${info.usbVendorId.toString(16)}` : '');

      activeConnection = { port, writer, baudRate: baud, label };
      return label;
    } catch {
      // Пробуем следующую скорость
      continue;
    }
  }

  throw new Error(
    'Не удалось открыть Serial порт ни на одной скорости. ' +
      'Проверьте драйвер принтера (CH340/CP210x) и переподключите устройство.',
  );
}

// --- Отключение ---

export async function disconnectBrowserSerialPrinter(): Promise<void> {
  try {
    if (activeConnection?.writer) {
      try {
        await activeConnection.writer.close();
      } catch {
        // Writer may already be closed by the browser/driver.
      }
      activeConnection.writer.releaseLock();
    }
    if (activeConnection?.port) {
      await activeConnection.port.close();
    }
  } catch {
    // Игнорируем ошибки закрытия
  } finally {
    activeConnection = null;
  }
}

// --- Отправка команды ---

async function sendSerialCommand(command: string): Promise<void> {
  if (!activeConnection) {
    throw new Error('Serial принтер не подключён. Сначала вызовите connectBrowserSerialPrinter().');
  }

  const bytes = new TextEncoder().encode(command);

  // Получаем свежий writer — stream мог быть заблокирован после предыдущей записи
  let writer: WritableStreamDefaultWriter;
  try {
    writer = activeConnection.port.writable.getWriter();
  } catch {
    // Если не получилось — пересоздаём writer
    writer = activeConnection.writer;
  }

  try {
    await writer.write(bytes);
    await writer.ready;
  } finally {
    try {
      writer.releaseLock();
    } catch {
      // Игнорируем
    }
  }

  activeConnection.writer = writer;
}

// --- Печать этикеток ---

/**
 * Напечатать тестовую TSPL этикетку.
 * @returns true если отправка удалась
 */
export async function printSerialTestLabel(): Promise<boolean> {
  try {
    if (!activeConnection) {
      await connectBrowserSerialPrinter();
    }
    if (!activeConnection) throw new Error('Serial принтер не выбран');

    const command = buildTsplLabel({
      title: 'Open-Factory.ru',
      subtitle: 'TEST PRINT',
      qrValue: 'https://open-factory.ru',
      footer: '60 x 30 mm',
    });

    await sendSerialCommand(command);
    toast.success(`TSPL отправлен на ${activeConnection.label}`);
    return true;
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Не удалось отправить печать через Serial';
    toast.error(message);
    return false;
  }
}

/**
 * Напечатать QR-этикетку через Serial.
 * @param title Заголовок на этикетке
 * @param value QR-код (ссылка или текст)
 * @returns true если отправка удалась
 */
export async function printSerialQrLabel(title: string, value: string): Promise<boolean> {
  try {
    if (!activeConnection) {
      await connectBrowserSerialPrinter();
    }
    if (!activeConnection) throw new Error('Serial принтер не выбран');

    const command = buildTsplLabel({
      title: title || 'Open-Factory.ru',
      subtitle: 'QR',
      qrValue: value,
      footer: 'open-factory.ru',
    });

    await sendSerialCommand(command);
    toast.success(`QR отправлен на ${activeConnection.label}`);
    return true;
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Не удалось отправить печать через Serial';
    toast.error(message);
    return false;
  }
}

/**
 * Отправить произвольную TSPL команду на Serial принтер.
 * @param command Сырая TSPL команда
 * @returns true если отправка удалась
 */
export async function printSerialRaw(command: string): Promise<boolean> {
  try {
    if (!activeConnection) {
      await connectBrowserSerialPrinter();
    }
    if (!activeConnection) throw new Error('Serial принтер не выбран');

    await sendSerialCommand(command);
    toast.success(`Команда (${command.length} байт) отправлена на ${activeConnection.label}`);
    return true;
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Не удалось отправить команду через Serial';
    toast.error(message);
    return false;
  }
}
