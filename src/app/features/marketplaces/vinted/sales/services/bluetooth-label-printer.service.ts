import { Injectable, signal } from '@angular/core';

/** Bekannte GATT-Service-UUIDs gängiger Bluetooth-Thermodrucker (u. a. Munbyn RW403B/RW402B/ITPP). */
export const KNOWN_PRINTER_BLE_SERVICES: readonly string[] = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
  '0000af30-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
  '0000fee7-0000-1000-8000-00805f9b34fb',
];

const IGNORED_SYSTEM_SERVICE_PREFIXES = ['00001800-', '00001801-', '0000180a-', '0000180f-'];
const CHUNK_SIZE_NO_RESPONSE = 120;
const CHUNK_SIZE_WITH_RESPONSE = 180;
const PACE_DELAY_MS = 8;
const PACE_EVERY_CHUNKS = 3;

export interface WebBluetoothCharacteristic {
  readonly uuid: string;
  readonly properties: {
    readonly write?: boolean;
    readonly writeWithoutResponse?: boolean;
  };
  writeValueWithoutResponse?(value: BufferSource): Promise<void>;
  writeValueWithResponse?(value: BufferSource): Promise<void>;
  writeValue?(value: BufferSource): Promise<void>;
}

export interface WebBluetoothService {
  readonly uuid: string;
  getCharacteristics(): Promise<readonly WebBluetoothCharacteristic[]>;
}

export interface WebBluetoothGattServer {
  readonly connected: boolean;
  connect(): Promise<WebBluetoothGattServer>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<WebBluetoothService>;
  getPrimaryServices?(): Promise<readonly WebBluetoothService[]>;
}

export interface WebBluetoothDevice {
  readonly id: string;
  readonly name?: string;
  readonly gatt?: WebBluetoothGattServer;
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

export interface WebBluetoothApi {
  requestDevice(options: {
    acceptAllDevices?: boolean;
    optionalServices?: readonly string[];
  }): Promise<WebBluetoothDevice>;
}

export type BluetoothConnectResult =
  { readonly status: 'connected'; readonly deviceName: string } | { readonly status: 'cancelled' };

function getBluetoothApi(): WebBluetoothApi | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & { readonly bluetooth?: WebBluetoothApi };
  return nav.bluetooth ?? null;
}

function isUserCancelError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name === 'NotFoundError' ||
    error.name === 'AbortError' ||
    /cancelled|canceled/i.test(error.message)
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Verbindet Bluetooth-Thermodrucker (z. B. Munbyn RW403B) direkt aus Chrome/Edge per Web Bluetooth
 * und streamt TSPL-Druckdaten in schonenden BLE-Paketen an den Drucker.
 */
@Injectable({ providedIn: 'root' })
export class BluetoothLabelPrinterService {
  readonly supported = !!getBluetoothApi();
  readonly connectedDeviceName = signal<string | null>(null);
  readonly connecting = signal(false);
  readonly printing = signal(false);
  readonly progress = signal(0);

  private device: WebBluetoothDevice | null = null;
  private characteristic: WebBluetoothCharacteristic | null = null;
  private readonly onDisconnected = () => {
    this.characteristic = null;
    this.connectedDeviceName.set(null);
  };

  isConnected(): boolean {
    return !!this.device?.gatt?.connected && !!this.characteristic;
  }

  /** Öffnet die Browser-Bluetooth-Auswahl und sucht den schreibbaren Druck-Kanal. */
  async connect(): Promise<BluetoothConnectResult> {
    const bluetooth = getBluetoothApi();
    if (!bluetooth) {
      throw new Error(
        'Bluetooth-Direktdruck wird in diesem Browser nicht unterstützt. Nutze Chrome oder Edge oder wähle den Systemdrucker.',
      );
    }

    this.connecting.set(true);
    try {
      const selected = await bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: [...KNOWN_PRINTER_BLE_SERVICES],
      });

      this.detachDevice();
      this.device = selected;
      this.device.addEventListener?.('gattserverdisconnected', this.onDisconnected);

      await this.openWritableChannel(selected);
      const name = selected.name?.trim() || 'Bluetooth-Drucker';
      this.connectedDeviceName.set(name);
      return { status: 'connected', deviceName: name };
    } catch (error) {
      if (isUserCancelError(error)) return { status: 'cancelled' };
      this.disconnect();
      throw error instanceof Error
        ? error
        : new Error('Verbindung zum Bluetooth-Drucker fehlgeschlagen.');
    } finally {
      this.connecting.set(false);
    }
  }

  disconnect(): void {
    const current = this.device;
    this.detachDevice();
    try {
      if (current?.gatt?.connected) current.gatt.disconnect();
    } catch {
      // Bereits getrennt.
    }
    this.connectedDeviceName.set(null);
  }

  /**
   * Sendet vorbereitete TSPL-Druckdaten an den verbundenen Bluetooth-Drucker.
   * Stellt bei getrennter Verbindung nach Möglichkeit automatisch die GATT-Verbindung wieder her.
   */
  async sendRaw(payload: Uint8Array, onProgress?: (percent: number) => void): Promise<void> {
    if (!this.device) {
      throw new Error('Kein Bluetooth-Drucker verbunden.');
    }
    if (!this.isConnected()) {
      await this.openWritableChannel(this.device);
    }
    const target = this.characteristic;
    if (!target) {
      throw new Error('Der Drucker stellt keinen schreibbaren Bluetooth-Kanal bereit.');
    }

    this.printing.set(true);
    this.progress.set(0);
    onProgress?.(0);

    try {
      const useWithoutResponse =
        !!target.properties.writeWithoutResponse &&
        typeof target.writeValueWithoutResponse === 'function';
      const chunkSize = useWithoutResponse ? CHUNK_SIZE_NO_RESPONSE : CHUNK_SIZE_WITH_RESPONSE;
      const total = Math.max(1, payload.byteLength);
      let chunkIndex = 0;

      for (let offset = 0; offset < payload.byteLength; offset += chunkSize) {
        const chunk = payload.slice(offset, Math.min(offset + chunkSize, payload.byteLength));
        await this.writeChunk(target, chunk, useWithoutResponse);
        chunkIndex++;
        if (useWithoutResponse && chunkIndex % PACE_EVERY_CHUNKS === 0) {
          await delay(PACE_DELAY_MS);
        }
        const percent = Math.min(100, Math.round(((offset + chunk.byteLength) / total) * 100));
        this.progress.set(percent);
        onProgress?.(percent);
      }

      this.progress.set(100);
      onProgress?.(100);
    } finally {
      this.printing.set(false);
    }
  }

  private detachDevice(): void {
    if (this.device) {
      this.device.removeEventListener?.('gattserverdisconnected', this.onDisconnected);
    }
    this.device = null;
    this.characteristic = null;
  }

  private async openWritableChannel(device: WebBluetoothDevice): Promise<void> {
    if (!device.gatt) {
      throw new Error('Dieses Bluetooth-Gerät unterstützt keinen GATT-Druckkanal.');
    }
    const server = await device.gatt.connect();
    const characteristic = await this.findWritableCharacteristic(server);
    if (!characteristic) {
      throw new Error(
        'Für diesen Bluetooth-Drucker wurde kein kompatibler Druckkanal gefunden. Prüfe, ob der Drucker eingeschaltet ist und nicht gleichzeitig mit einer anderen App verbunden ist.',
      );
    }
    this.characteristic = characteristic;
  }

  private async findWritableCharacteristic(
    server: WebBluetoothGattServer,
  ): Promise<WebBluetoothCharacteristic | null> {
    let fallbackWrite: WebBluetoothCharacteristic | null = null;

    // 1. Bekannte Drucker-Services in priorisierter Reihenfolge prüfen.
    for (const serviceUuid of KNOWN_PRINTER_BLE_SERVICES) {
      try {
        const service = await server.getPrimaryService(serviceUuid);
        const match = await this.pickCharacteristicFromService(service);
        if (match?.properties.writeWithoutResponse) return match;
        if (match && !fallbackWrite) fallbackWrite = match;
      } catch {
        // Service existiert auf diesem Drucker nicht.
      }
    }
    if (fallbackWrite) return fallbackWrite;

    // 2. Fallback: alle freigegebenen Services durchgehen (ohne GAP/GATT-Systemdienste).
    if (typeof server.getPrimaryServices === 'function') {
      try {
        const services = await server.getPrimaryServices();
        for (const service of services) {
          const uuid = service.uuid.toLowerCase();
          if (IGNORED_SYSTEM_SERVICE_PREFIXES.some((prefix) => uuid.startsWith(prefix))) continue;
          const match = await this.pickCharacteristicFromService(service);
          if (match?.properties.writeWithoutResponse) return match;
          if (match && !fallbackWrite) fallbackWrite = match;
        }
      } catch {
        // Fallback fehlgeschlagen.
      }
    }

    return fallbackWrite;
  }

  private async pickCharacteristicFromService(
    service: WebBluetoothService,
  ): Promise<WebBluetoothCharacteristic | null> {
    const characteristics = await service.getCharacteristics();
    const noResponse = characteristics.find((c) => c.properties.writeWithoutResponse);
    if (noResponse) return noResponse;
    return characteristics.find((c) => c.properties.write) ?? null;
  }

  private async writeChunk(
    characteristic: WebBluetoothCharacteristic,
    chunk: Uint8Array,
    useWithoutResponse: boolean,
  ): Promise<void> {
    const buffer = new ArrayBuffer(chunk.byteLength);
    new Uint8Array(buffer).set(chunk);
    if (useWithoutResponse && characteristic.writeValueWithoutResponse) {
      await characteristic.writeValueWithoutResponse(buffer);
      return;
    }
    if (characteristic.writeValueWithResponse) {
      await characteristic.writeValueWithResponse(buffer);
      return;
    }
    if (characteristic.writeValue) {
      await characteristic.writeValue(buffer);
      return;
    }
    throw new Error('Der Bluetooth-Druckkanal unterstützt keine Schreibzugriffe.');
  }
}
