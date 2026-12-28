import { Injectable, signal } from '@angular/core';
import {
  MUNBYN_BLE_CONTROL_UUID,
  MUNBYN_BLE_DATA_UUID,
  MUNBYN_BLE_NOTIFY_UUID,
  MUNBYN_BLE_SERVICE_UUID,
  buildMunbynCancelFrame,
  buildMunbynEndFrame,
  buildMunbynPrintFrame,
  buildMunbynStatusFrame,
  describeMunbynStatusError,
  munbynPacketCount,
  munbynSectionCount,
  parseMunbynReport,
  type MunbynLabelRaster,
} from '../models/munbyn-ble-protocol';

/** Bekannte GATT-Service-UUIDs gängiger Bluetooth-Thermodrucker (inkl. Munbyn RW403B 0xabf0). */
export const KNOWN_PRINTER_BLE_SERVICES: readonly string[] = [
  MUNBYN_BLE_SERVICE_UUID,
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

export type BluetoothPrinterProtocol = 'munbyn-ble' | 'tspl';

const IGNORED_SYSTEM_SERVICE_PREFIXES = ['00001800-', '00001801-', '0000180a-', '0000180f-'];
const CHUNK_SIZE_NO_RESPONSE = 120;
const CHUNK_SIZE_WITH_RESPONSE = 180;
const CHUNK_SIZE_SAFE_FALLBACK = 20;
const PACE_DELAY_MS = 8;
const PACE_EVERY_CHUNKS = 3;

const MUNBYN_READY_WAIT_MS = 10_000;
const MUNBYN_SECTION_WAIT_MS = 10_000;
const MUNBYN_DONE_WAIT_MS = 15_000;
const MUNBYN_POLL_INTERVAL_MS = 500;
const MUNBYN_WAIT_STEP_MS = 35;

export interface WebBluetoothCharacteristic {
  readonly uuid: string;
  readonly value?: DataView | null;
  readonly properties: {
    readonly write?: boolean;
    readonly writeWithoutResponse?: boolean;
    readonly notify?: boolean;
  };
  writeValueWithoutResponse?(value: BufferSource): Promise<void>;
  writeValueWithResponse?(value: BufferSource): Promise<void>;
  writeValue?(value: BufferSource): Promise<void>;
  startNotifications?(): Promise<WebBluetoothCharacteristic>;
  stopNotifications?(): Promise<WebBluetoothCharacteristic>;
  addEventListener?(type: string, listener: (event: Event) => void): void;
  removeEventListener?(type: string, listener: (event: Event) => void): void;
}

export interface WebBluetoothService {
  readonly uuid: string;
  getCharacteristic?(uuid: string): Promise<WebBluetoothCharacteristic>;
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
  | {
      readonly status: 'connected';
      readonly deviceName: string;
      readonly protocol: BluetoothPrinterProtocol;
    }
  | { readonly status: 'cancelled' };

type ActiveChannel =
  | {
      readonly protocol: 'munbyn-ble';
      readonly control: WebBluetoothCharacteristic;
      readonly notify: WebBluetoothCharacteristic;
      readonly data: WebBluetoothCharacteristic;
    }
  | {
      readonly protocol: 'tspl';
      readonly write: WebBluetoothCharacteristic;
    };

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

function toArrayBuffer(chunk: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(chunk.byteLength);
  new Uint8Array(buffer).set(chunk);
  return buffer;
}

function normalizeUuid(uuid: string): string {
  return uuid.toLowerCase();
}

/**
 * Verbindet Bluetooth-Thermodrucker direkt aus Chrome/Edge per Web Bluetooth.
 * Erkennt Munbyn RealWriter-Drucker (z. B. RW403B) automatisch am BLE-Service 0xabf0
 * und nutzt für andere Bluetooth-Etikettendrucker den generischen TSPL2-Kanal.
 */
@Injectable({ providedIn: 'root' })
export class BluetoothLabelPrinterService {
  readonly supported = !!getBluetoothApi();
  readonly connectedDeviceName = signal<string | null>(null);
  readonly connectedProtocol = signal<BluetoothPrinterProtocol | null>(null);
  readonly connecting = signal(false);
  readonly printing = signal(false);
  readonly progress = signal(0);

  private device: WebBluetoothDevice | null = null;
  private channel: ActiveChannel | null = null;
  private maxChunkOverride: number | null = null;

  private readonly onDisconnected = () => {
    this.channel = null;
    this.connectedDeviceName.set(null);
    this.connectedProtocol.set(null);
  };

  isConnected(): boolean {
    return !!this.device?.gatt?.connected && !!this.channel;
  }

  /** Öffnet die Browser-Bluetooth-Auswahl und erkennt automatisch das Druckerprotokoll. */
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

      const channel = await this.openChannel(selected);
      const name = selected.name?.trim() || 'Bluetooth-Drucker';
      this.connectedDeviceName.set(name);
      this.connectedProtocol.set(channel.protocol);
      return { status: 'connected', deviceName: name, protocol: channel.protocol };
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
    this.connectedProtocol.set(null);
  }

  /**
   * Druckt ein oder mehrere Monochrom-Raster über das Munbyn-BLE-Protokoll (Service 0xabf0)
   * mit Aufweck-Statusabfrage, Cancel, sektionsweiser Bestätigung und Druckende-Prüfung.
   */
  async printMunbynLabels(
    rasters: readonly MunbynLabelRaster[],
    onProgress?: (percent: number) => void,
  ): Promise<void> {
    if (!rasters.length) return;
    const channel = await this.ensureConnectedChannel();
    if (channel.protocol !== 'munbyn-ble') {
      throw new Error('Der verbundene Drucker nutzt nicht das Munbyn-BLE-Protokoll.');
    }

    const totalSections = Math.max(
      1,
      rasters.reduce((sum, raster) => sum + munbynSectionCount(raster), 0),
    );
    let completedSections = 0;

    let step: 'wake' | 'clear' | 'send' | 'done' = 'wake';
    let ackSeen = false;
    let doneSeen = false;
    let deviceError: number | null = null;

    const handleNotification = (event: Event) => {
      const target = event.target as WebBluetoothCharacteristic | null;
      const view = target?.value;
      if (!view) return;
      const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
      const report = parseMunbynReport(bytes);
      if (report.failed) {
        deviceError = report.status || 0xff;
      }
      const idle = report.statusKnown && report.status === 0;
      if (step === 'wake' && idle) {
        ackSeen = true;
      } else if (step === 'clear' && report.cancelled) {
        ackSeen = true;
      } else if (step === 'send' && report.sectionTaken) {
        ackSeen = true;
      } else if (step === 'done' && idle) {
        doneSeen = true;
      }
    };

    this.printing.set(true);
    this.progress.set(0);
    onProgress?.(0);

    const statusFrame = buildMunbynStatusFrame();
    const cancelFrame = buildMunbynCancelFrame();
    const endFrame = buildMunbynEndFrame();

    try {
      channel.notify.addEventListener?.('characteristicvaluechanged', handleNotification);
      await channel.notify.startNotifications?.();

      const assertHealthy = () => {
        if (deviceError !== null) {
          throw new Error(describeMunbynStatusError(deviceError));
        }
        if (!this.device?.gatt?.connected) {
          throw new Error('Die Bluetooth-Verbindung zum Drucker wurde unterbrochen.');
        }
      };

      const waitForFlag = async (
        predicate: () => boolean,
        timeoutMs: number,
        timeoutMessage: string,
        repeatFrame?: Uint8Array,
      ) => {
        const started = Date.now();
        let lastSent = started;
        while (!predicate()) {
          assertHealthy();
          const now = Date.now();
          if (now - started >= timeoutMs) {
            throw new Error(timeoutMessage);
          }
          if (repeatFrame && now - lastSent >= MUNBYN_POLL_INTERVAL_MS) {
            await this.writeFrame(channel.control, repeatFrame, true);
            lastSent = Date.now();
          }
          await delay(MUNBYN_WAIT_STEP_MS);
        }
        assertHealthy();
      };

      for (const raster of rasters) {
        deviceError = null;

        // 1. Drucker aufwecken und sicherstellen, dass er bereit (idle) ist.
        step = 'wake';
        ackSeen = false;
        await this.writeFrame(channel.control, statusFrame, true);
        await waitForFlag(
          () => ackSeen,
          MUNBYN_READY_WAIT_MS,
          'Der Munbyn-Drucker antwortet nicht. Prüfe, ob er eingeschaltet ist und nicht in einem anderen Tab verbunden ist.',
          statusFrame,
        );

        // 2. Eventuelle Restdaten eines früheren abgebrochenen Auftrags löschen.
        step = 'clear';
        ackSeen = false;
        await this.writeFrame(channel.control, cancelFrame, true);
        await waitForFlag(
          () => ackSeen,
          MUNBYN_SECTION_WAIT_MS,
          'Der Munbyn-Drucker hat den Start des Druckauftrags nicht bestätigt.',
        );

        // 3. Bild in Sektionen senden und jede Sektion bestätigen lassen.
        step = 'send';
        const sections = munbynSectionCount(raster);
        for (let s = 0; s < sections; s++) {
          ackSeen = false;
          const packets = munbynPacketCount(raster, s);
          for (let p = 0; p < packets; p++) {
            assertHealthy();
            const frame = buildMunbynPrintFrame(raster, s, p);
            await this.writeFrame(channel.data, frame, false);
          }
          await waitForFlag(
            () => ackSeen,
            MUNBYN_SECTION_WAIT_MS,
            'Der Munbyn-Drucker hat den Bildabschnitt nicht bestätigt.',
          );
          completedSections++;
          const percent = Math.min(96, Math.round((completedSections / totalSections) * 96));
          this.progress.set(percent);
          onProgress?.(percent);
        }

        // 4. Druckauftrag beenden und warten, bis der Drucker wieder bereit (idle) meldet.
        step = 'done';
        doneSeen = false;
        await this.writeFrame(channel.control, endFrame, true);
        await this.writeFrame(channel.control, statusFrame, true);
        await waitForFlag(
          () => doneSeen,
          MUNBYN_DONE_WAIT_MS,
          'Die Druckdaten wurden gesendet, der Drucker hat das Druckende aber nicht bestätigt.',
          statusFrame,
        );
      }

      this.progress.set(100);
      onProgress?.(100);
    } finally {
      channel.notify.removeEventListener?.('characteristicvaluechanged', handleNotification);
      await channel.notify.stopNotifications?.().catch(() => undefined);
      this.printing.set(false);
    }
  }

  /** Sendet rohe TSPL-Druckdaten an einen generischen Bluetooth-Thermodrucker. */
  async sendRaw(payload: Uint8Array, onProgress?: (percent: number) => void): Promise<void> {
    const channel = await this.ensureConnectedChannel();
    if (channel.protocol !== 'tspl') {
      throw new Error('Dieser Bluetooth-Drucker benötigt das Munbyn-BLE-Protokoll.');
    }

    this.printing.set(true);
    this.progress.set(0);
    onProgress?.(0);

    try {
      await this.writeFrame(channel.write, payload, false, onProgress);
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
    this.channel = null;
    this.maxChunkOverride = null;
  }

  private async ensureConnectedChannel(): Promise<ActiveChannel> {
    if (!this.device) {
      throw new Error('Kein Bluetooth-Drucker verbunden.');
    }
    if (!this.isConnected()) {
      await this.openChannel(this.device);
    }
    if (!this.channel) {
      throw new Error('Der Drucker stellt keinen schreibbaren Bluetooth-Kanal bereit.');
    }
    return this.channel;
  }

  private async openChannel(device: WebBluetoothDevice): Promise<ActiveChannel> {
    if (!device.gatt) {
      throw new Error('Dieses Bluetooth-Gerät unterstützt keinen GATT-Druckkanal.');
    }
    const server = await device.gatt.connect();

    const munbyn = await this.tryOpenMunbynChannel(server);
    if (munbyn) {
      this.channel = munbyn;
      this.connectedProtocol.set('munbyn-ble');
      return munbyn;
    }

    const writable = await this.findGenericWritableCharacteristic(server);
    if (!writable) {
      throw new Error(
        'Für diesen Bluetooth-Drucker wurde kein kompatibler Druckkanal gefunden. Prüfe, ob der Drucker eingeschaltet ist und nicht gleichzeitig mit einer anderen App verbunden ist.',
      );
    }

    const generic: ActiveChannel = { protocol: 'tspl', write: writable };
    this.channel = generic;
    this.connectedProtocol.set('tspl');
    return generic;
  }

  private async tryOpenMunbynChannel(
    server: WebBluetoothGattServer,
  ): Promise<ActiveChannel | null> {
    try {
      const service = await server.getPrimaryService(MUNBYN_BLE_SERVICE_UUID);
      const characteristics = await service.getCharacteristics();
      const find = (uuid: string) =>
        characteristics.find((c) => normalizeUuid(c.uuid) === normalizeUuid(uuid)) ?? null;
      const control = find(MUNBYN_BLE_CONTROL_UUID);
      const notify = find(MUNBYN_BLE_NOTIFY_UUID);
      const data = find(MUNBYN_BLE_DATA_UUID);
      if (control && notify && data) {
        return { protocol: 'munbyn-ble', control, notify, data };
      }
      return null;
    } catch {
      return null;
    }
  }

  private async findGenericWritableCharacteristic(
    server: WebBluetoothGattServer,
  ): Promise<WebBluetoothCharacteristic | null> {
    let fallbackWrite: WebBluetoothCharacteristic | null = null;

    for (const serviceUuid of KNOWN_PRINTER_BLE_SERVICES) {
      if (normalizeUuid(serviceUuid) === normalizeUuid(MUNBYN_BLE_SERVICE_UUID)) continue;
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

    if (typeof server.getPrimaryServices === 'function') {
      try {
        const services = await server.getPrimaryServices();
        for (const service of services) {
          const uuid = normalizeUuid(service.uuid);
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

  private async writeFrame(
    characteristic: WebBluetoothCharacteristic,
    payload: Uint8Array,
    preferWithResponse: boolean,
    onProgress?: (percent: number) => void,
  ): Promise<void> {
    const canWriteWithResponse =
      !!characteristic.properties.write &&
      (typeof characteristic.writeValueWithResponse === 'function' ||
        typeof characteristic.writeValue === 'function');
    const canWriteWithoutResponse =
      !!characteristic.properties.writeWithoutResponse &&
      typeof characteristic.writeValueWithoutResponse === 'function';

    const useWithoutResponse = preferWithResponse
      ? !canWriteWithResponse && canWriteWithoutResponse
      : canWriteWithoutResponse;

    let chunkSize =
      this.maxChunkOverride ??
      (useWithoutResponse ? CHUNK_SIZE_NO_RESPONSE : CHUNK_SIZE_WITH_RESPONSE);
    const total = Math.max(1, payload.byteLength);
    let offset = 0;
    let chunkIndex = 0;

    while (offset < payload.byteLength) {
      const end = Math.min(offset + chunkSize, payload.byteLength);
      const chunk = payload.subarray(offset, end);
      try {
        await this.writeSingleChunk(characteristic, chunk, useWithoutResponse);
      } catch (error) {
        // Manche BLE-Adapter begrenzen Pakete auf 20 Bytes (Standard-MTU 23).
        if (chunkSize > CHUNK_SIZE_SAFE_FALLBACK) {
          chunkSize = CHUNK_SIZE_SAFE_FALLBACK;
          this.maxChunkOverride = CHUNK_SIZE_SAFE_FALLBACK;
          continue;
        }
        throw error;
      }
      offset = end;
      chunkIndex++;
      if (useWithoutResponse && chunkIndex % PACE_EVERY_CHUNKS === 0) {
        await delay(PACE_DELAY_MS);
      }
      if (onProgress) {
        const percent = Math.min(100, Math.round((offset / total) * 100));
        this.progress.set(percent);
        onProgress(percent);
      }
    }
  }

  private async writeSingleChunk(
    characteristic: WebBluetoothCharacteristic,
    chunk: Uint8Array,
    useWithoutResponse: boolean,
  ): Promise<void> {
    const buffer = toArrayBuffer(chunk);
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
