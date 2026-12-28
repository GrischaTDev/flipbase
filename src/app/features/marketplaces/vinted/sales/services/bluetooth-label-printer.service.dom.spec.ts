import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MUNBYN_BLE_CONTROL_UUID,
  MUNBYN_BLE_DATA_UUID,
  MUNBYN_BLE_NOTIFY_UUID,
  MUNBYN_BLE_SERVICE_UUID,
  type MunbynLabelRaster,
} from '../models/munbyn-ble-protocol';
import {
  BluetoothLabelPrinterService,
  KNOWN_PRINTER_BLE_SERVICES,
  type WebBluetoothApi,
  type WebBluetoothCharacteristic,
  type WebBluetoothDevice,
} from './bluetooth-label-printer.service';

const originalBluetoothDescriptor = Object.getOwnPropertyDescriptor(navigator, 'bluetooth');

function installMockBluetooth(api: WebBluetoothApi | undefined): void {
  Object.defineProperty(navigator, 'bluetooth', {
    configurable: true,
    value: api,
  });
}

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

afterEach(() => {
  if (originalBluetoothDescriptor) {
    Object.defineProperty(navigator, 'bluetooth', originalBluetoothDescriptor);
  } else {
    Reflect.deleteProperty(navigator, 'bluetooth');
  }
});

describe('BluetoothLabelPrinterService', () => {
  it('erkennt einen Munbyn RW403B an Service 0xabf0 und wickelt den kompletten Druckablauf ab', async () => {
    const idleReport = fromHex('551400c4080110c8011a0d1a06312e312e343120014a0130');
    const cancelAck = fromHex('550c80b1080510c8011a05080b120132');
    const sectionAck = fromHex('550c80b1080610c8011a05080b120132');

    let notifyListener: ((event: Event) => void) | null = null;
    const emitNote = (bytes: Uint8Array) => {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      notifyListener?.({ target: { value: view } } as unknown as Event);
    };

    const controlEvents: number[] = [];
    const control: WebBluetoothCharacteristic = {
      uuid: MUNBYN_BLE_CONTROL_UUID,
      properties: { write: true },
      writeValueWithResponse: vi.fn(async (value: BufferSource) => {
        const bytes =
          value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer);
        // Event steht nach dem 4-Byte-Frameheader bei Index 5 (Tag 0x08, Wert = Event).
        const event = bytes[5] ?? 0;
        controlEvents.push(event);
        if (event === 1) queueMicrotask(() => emitNote(idleReport));
        if (event === 5) queueMicrotask(() => emitNote(cancelAck));
      }),
    };

    const dataFrames: Uint8Array[] = [];
    const data: WebBluetoothCharacteristic = {
      uuid: MUNBYN_BLE_DATA_UUID,
      properties: { writeWithoutResponse: true },
      writeValueWithoutResponse: vi.fn(async (value: BufferSource) => {
        const bytes =
          value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer);
        dataFrames.push(bytes);
        // Sobald der erste Daten-Frame durch ist, Sektion quittieren.
        queueMicrotask(() => emitNote(sectionAck));
      }),
    };

    const notify: WebBluetoothCharacteristic = {
      uuid: MUNBYN_BLE_NOTIFY_UUID,
      properties: { notify: true },
      startNotifications: vi.fn(async () => notify),
      stopNotifications: vi.fn(async () => notify),
      addEventListener: (_type, listener) => {
        notifyListener = listener;
      },
      removeEventListener: () => {
        notifyListener = null;
      },
    };

    const server = {
      connected: true,
      connect: vi.fn(),
      disconnect: vi.fn(() => {
        server.connected = false;
      }),
      getPrimaryService: vi.fn(async (uuid: string) => {
        if (uuid === MUNBYN_BLE_SERVICE_UUID) {
          return {
            uuid,
            getCharacteristics: async () => [control, notify, data],
          };
        }
        throw new Error('Not found');
      }),
    };
    server.connect.mockResolvedValue(server);

    const device: WebBluetoothDevice = {
      id: 'rw403b-id',
      name: 'RW403B-N289F',
      gatt: server,
    };
    installMockBluetooth({ requestDevice: vi.fn(async () => device) });

    const service = new BluetoothLabelPrinterService();
    const connected = await service.connect();
    expect(connected).toEqual({
      status: 'connected',
      deviceName: 'RW403B-N289F',
      protocol: 'munbyn-ble',
    });
    expect(service.connectedProtocol()).toBe('munbyn-ble');

    const raster: MunbynLabelRaster = {
      width: 832,
      height: 2,
      rowBytes: 104,
      pixels: new Uint8Array(208).fill(0xaa),
    };
    const updates: number[] = [];
    await service.printMunbynLabels([raster], (percent) => updates.push(percent));

    // Ablauf: Status-Abfrage (1), Cancel (5), End (10), Abschluss-Status (1).
    expect(controlEvents).toEqual([1, 5, 10, 1]);
    expect(dataFrames.length).toBeGreaterThan(0);
    expect(updates.at(-1)).toBe(100);
  });

  it('verbindet einen generischen TSPL-Drucker über einen bekannten BLE-Service und sendet Chunks', async () => {
    const written: Uint8Array[] = [];
    const characteristic: WebBluetoothCharacteristic = {
      uuid: '00002af1-0000-1000-8000-00805f9b34fb',
      properties: { writeWithoutResponse: true },
      writeValueWithoutResponse: vi.fn(async (value: BufferSource) => {
        const buffer =
          value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer);
        written.push(buffer);
      }),
    };

    let disconnectHandler: (() => void) | null = null;
    const server = {
      connected: true,
      connect: vi.fn(),
      disconnect: vi.fn(() => {
        server.connected = false;
        disconnectHandler?.();
      }),
      getPrimaryService: vi.fn(async (uuid: string) => {
        if (uuid === KNOWN_PRINTER_BLE_SERVICES[1]) {
          return {
            uuid,
            getCharacteristics: async () => [characteristic],
          };
        }
        throw new Error('Not found');
      }),
    };
    server.connect.mockResolvedValue(server);

    const device: WebBluetoothDevice = {
      id: 'tspl-id',
      name: 'ITPP130B',
      gatt: server,
      addEventListener: (_event, listener) => {
        disconnectHandler = listener;
      },
      removeEventListener: () => {
        disconnectHandler = null;
      },
    };

    const requestDevice = vi.fn(async () => device);
    installMockBluetooth({ requestDevice });

    const service = new BluetoothLabelPrinterService();
    expect(service.supported).toBe(true);

    const result = await service.connect();
    expect(result).toEqual({ status: 'connected', deviceName: 'ITPP130B', protocol: 'tspl' });
    expect(service.connectedDeviceName()).toBe('ITPP130B');
    expect(service.connectedProtocol()).toBe('tspl');
    expect(service.isConnected()).toBe(true);

    const payload = new Uint8Array(300).map((_, i) => i % 256);
    const updates: number[] = [];
    await service.sendRaw(payload, (percent) => updates.push(percent));

    const totalWritten = written.reduce((sum, chunk) => sum + chunk.byteLength, 0);
    expect(totalWritten).toBe(300);
    expect(written.length).toBeGreaterThan(1);
    expect(updates.at(-1)).toBe(100);

    service.disconnect();
    expect(service.connectedDeviceName()).toBeNull();
    expect(service.connectedProtocol()).toBeNull();
    expect(service.isConnected()).toBe(false);
  });

  it('meldet einen Benutzerabbruch im Auswahlfenster ohne Fehlermeldung', async () => {
    installMockBluetooth({
      requestDevice: vi.fn(async () => {
        const error = new Error('User cancelled the requestDevice() chooser.');
        error.name = 'NotFoundError';
        throw error;
      }),
    });

    const service = new BluetoothLabelPrinterService();
    await expect(service.connect()).resolves.toEqual({ status: 'cancelled' });
    expect(service.connectedDeviceName()).toBeNull();
  });
});
