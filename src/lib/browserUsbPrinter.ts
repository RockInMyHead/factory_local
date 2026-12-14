import { printerErrorMessage } from '@/lib/printerErrors';
import { toast } from 'sonner';
import { buildTsplLabel } from '@/lib/tsplLabel';

type UsbPrinterConnection = {
  device: UsbDeviceLike;
  interfaceNumber: number;
  endpointNumber: number;
  label: string;
};

type UsbDeviceLike = {
  opened: boolean;
  productName?: string;
  manufacturerName?: string;
  configuration?: UsbConfigurationLike | null;
  configurations?: UsbConfigurationLike[];
  open: () => Promise<void>;
  close?: () => Promise<void>;
  selectConfiguration: (configurationValue: number) => Promise<void>;
  claimInterface: (interfaceNumber: number) => Promise<void>;
  releaseInterface?: (interfaceNumber: number) => Promise<void>;
  transferOut: (endpointNumber: number, data: BufferSource) => Promise<unknown>;
};

type UsbConfigurationLike = {
  configurationValue: number;
  interfaces: UsbInterfaceLike[];
};

type UsbInterfaceLike = {
  interfaceNumber: number;
  claimed?: boolean;
  alternates: UsbAlternateInterfaceLike[];
};

type UsbAlternateInterfaceLike = {
  interfaceClass?: number;
  endpoints: UsbEndpointLike[];
};

type UsbEndpointLike = {
  endpointNumber: number;
  direction: 'in' | 'out';
  type?: string;
  packetSize?: number;
};

type UsbNavigator = Navigator & {
  usb?: {
    requestDevice: (options: { filters: Array<Record<string, unknown>> }) => Promise<UsbDeviceLike>;
    getDevices?: () => Promise<UsbDeviceLike[]>;
  };
};

let activeConnection: UsbPrinterConnection | null = null;

export function isBrowserUsbPrinterSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean((navigator as UsbNavigator).usb);
}

export function getBrowserUsbPrinterName(): string {
  return activeConnection?.label || '';
}

export async function connectBrowserUsbPrinter(): Promise<string> {
  if (!isBrowserUsbPrinterSupported()) {
    throw new Error('Этот браузер не поддерживает прямую USB-печать. Используйте Chrome или Edge на Windows, macOS или Linux.');
  }

  const usb = (navigator as UsbNavigator).usb;
  if (!usb) throw new Error('WebUSB недоступен');

  const device = await usb.requestDevice({ filters: [] });
  const connection = await openUsbPrinterDevice(device);
  activeConnection = connection;
  return connection.label;
}

export async function reconnectKnownBrowserUsbPrinter(): Promise<string | null> {
  if (!isBrowserUsbPrinterSupported()) return null;
  const usb = (navigator as UsbNavigator).usb;
  const devices = await usb?.getDevices?.();
  const first = devices?.[0];
  if (!first) return null;
  activeConnection = await openUsbPrinterDevice(first);
  return activeConnection.label;
}

export async function printBrowserUsbTestLabel(): Promise<boolean> {
  const command = buildTsplLabel({
    title: 'Open-Factory.ru',
    subtitle: 'TEST PRINT',
    qrValue: 'https://open-factory.ru',
    footer: '60 x 30 mm',
  });
  return sendBrowserUsbRaw(command);
}

export async function printBrowserUsbQrLabel(title: string, value: string): Promise<boolean> {
  const command = buildTsplLabel({
    title: title || 'Open-Factory.ru',
    subtitle: 'QR',
    qrValue: value,
    footer: 'open-factory.ru',
  });
  return sendBrowserUsbRaw(command);
}

async function openUsbPrinterDevice(device: UsbDeviceLike): Promise<UsbPrinterConnection> {
  if (!device.opened) await device.open();
  if (!device.configuration) {
    const configValue = device.configurations?.[0]?.configurationValue || 1;
    await device.selectConfiguration(configValue);
  }

  const configuration = device.configuration || device.configurations?.[0];
  const endpoint = findWritableEndpoint(configuration);
  if (!endpoint) {
    throw new Error('USB-устройство найдено, но у него нет доступного OUT endpoint для печати.');
  }

  await device.claimInterface(endpoint.interfaceNumber);
  return {
    device,
    interfaceNumber: endpoint.interfaceNumber,
    endpointNumber: endpoint.endpointNumber,
    label: [device.manufacturerName, device.productName].filter(Boolean).join(' ') || 'USB-принтер',
  };
}

function findWritableEndpoint(configuration?: UsbConfigurationLike | null) {
  for (const iface of configuration?.interfaces || []) {
    for (const alternate of iface.alternates || []) {
      const outEndpoint = (alternate.endpoints || []).find((endpoint) => endpoint.direction === 'out');
      if (outEndpoint) {
        return {
          interfaceNumber: iface.interfaceNumber,
          endpointNumber: outEndpoint.endpointNumber,
        };
      }
    }
  }
  return null;
}

export async function sendBrowserUsbRaw(command: string): Promise<boolean> {
  try {
    if (!activeConnection) {
      await connectBrowserUsbPrinter();
    }
    if (!activeConnection) throw new Error('USB-принтер не выбран');
    const bytes = new TextEncoder().encode(command);
    await activeConnection.device.transferOut(activeConnection.endpointNumber, bytes);
    toast.success(`Печать отправлена напрямую на ${activeConnection.label}`);
    return true;
  } catch (e) {
    console.error('USB print failed',e);
    toast.error(printerErrorMessage(e));
    return false;
  }
}
