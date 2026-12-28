import { afterEach, describe, expect, it, vi } from 'vitest';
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

afterEach(() => {
  if (originalBluetoothDescriptor) {
    Object.defineProperty(navigator, 'bluetooth', originalBluetoothDescriptor);
  } else {
    Reflect.deleteProperty(navigator, 'bluetooth');
  }
});

describe('BluetoothLabelPrinterService', () => {
  it('verbindet einen Munbyn-Drucker über einen bekannten BLE-Service und sendet Chunks', async () => {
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
        if (uuid === KNOWN_PRINTER_BLE_SERVICES[0]) {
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
      id: 'rw403b-id',
      name: 'RW403B-N289F',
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
    expect(result).toEqual({ status: 'connected', deviceName: 'RW403B-N289F' });
    expect(service.connectedDeviceName()).toBe('RW403B-N289F');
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
