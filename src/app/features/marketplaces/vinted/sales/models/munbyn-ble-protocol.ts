/**
 * BLE-Protokoll für Munbyn RealWriter-Drucker (z. B. RW403B).
 *
 * Über USB/Bluetooth-Classic akzeptiert der RW403B TSPL, über BLE dagegen ausschließlich
 * dieses gerahmte Protobuf-Protokoll auf Service 0xabf0 (Control 0xabf1, Notify 0xabf3, Data 0xabf4).
 */
export const MUNBYN_BLE_SERVICE_UUID = '0000abf0-0000-1000-8000-00805f9b34fb';
export const MUNBYN_BLE_CONTROL_UUID = '0000abf1-0000-1000-8000-00805f9b34fb';
export const MUNBYN_BLE_NOTIFY_UUID = '0000abf3-0000-1000-8000-00805f9b34fb';
export const MUNBYN_BLE_DATA_UUID = '0000abf4-0000-1000-8000-00805f9b34fb';

export const MUNBYN_DOTS_PER_MM = 8;
/** Druckkopfbreite des Munbyn RW403B: 104 mm × 8 dots/mm = 832 Dots (104 Bytes/Zeile). */
export const MUNBYN_HEAD_WIDTH_DOTS = 832;
export const MUNBYN_PACKET_BYTES = 400;
export const MUNBYN_SECTION_BYTES = 8192;
export const MUNBYN_STATUS_FRAME_BYTES = 128;

export const MUNBYN_STATUS_BUSY = 0x001;
export const MUNBYN_STATUS_ERRORS = 0x0fe;

const FRAME_START = 0x55;
const FRAME_HEADER_BYTES = 4;
const FRAME_LENGTH_MAX = 0x3fff;

const EVENT_INFO = 1;
const EVENT_PRINT = 4;
const EVENT_CANCEL = 5;
const EVENT_REPORT = 6;
const EVENT_END = 10;

const MSG_EVENT = 1;
const MSG_REPLY_CODE = 2;
const MSG_REPLY_DATA = 3;
const MSG_SEND_DATA = 5;

const CODE_CODE = 1;
const CODE_INFO = 2;
const INFO_STATUS = 9;

const PRINT_PAGE = 1;
const PRINT_IMAGE = 2;
const PRINT_IMAGE_LENGTH = 3;
const PRINT_PACKETS = 4;
const PRINT_PACKET = 5;
const PRINT_WIDTH_MM = 6;
const PRINT_SECTIONS = 7;
const PRINT_SECTION_LENGTH = 10;
const PRINT_SECTION = 12;

const CODE_OK = 200;
const REPORT_STATUS = 10;
const REPORT_SECTION = 11;
const SECTION_TAKEN = 2;
const REPORT_STOPPED = 13;
const PRINT_STOPPED = 1;

const DEFAULT_THRESHOLD = 185;

/** 1-Bit-Monochrom-Raster für den Munbyn RW403B (MSB zuerst, 1 = schwarz, 0 = weiß). */
export interface MunbynLabelRaster {
  readonly width: number;
  readonly height: number;
  readonly rowBytes: number;
  readonly pixels: Uint8Array;
}

export interface MunbynReport {
  readonly sectionTaken: boolean;
  readonly cancelled: boolean;
  readonly statusKnown: boolean;
  readonly failed: boolean;
  readonly status: number;
}

class ProtobufWriter {
  private readonly buffer: number[] = [];

  byte(value: number): void {
    this.buffer.push(value & 0xff);
  }

  varint(value: number): void {
    let remaining = value >>> 0;
    while (remaining > 0x7f) {
      this.byte((remaining & 0x7f) | 0x80);
      remaining >>>= 7;
    }
    this.byte(remaining);
  }

  number(field: number, value: number): void {
    this.byte((field << 3) & 0xff);
    this.varint(value);
  }

  // sint32 (ZigZag): für nicht-negative Längen einfach 2 * value.
  sint(field: number, value: number): void {
    this.number(field, (value << 1) >>> 0);
  }

  bytes(field: number, data: Uint8Array): void {
    this.byte(((field << 3) | 2) & 0xff);
    this.varint(data.byteLength);
    for (const entry of data) this.buffer.push(entry);
  }

  toUint8Array(): Uint8Array {
    return Uint8Array.from(this.buffer);
  }
}

interface ProtobufField {
  readonly number: number;
  readonly value: number;
  readonly data: Uint8Array | null;
}

class ProtobufReader {
  private offset = 0;

  constructor(private readonly bytes: Uint8Array) {}

  private readVarint(): number | null {
    let value = 0;
    for (let shift = 0; this.offset < this.bytes.length && shift < 70; shift += 7) {
      const byte = this.bytes[this.offset++]!;
      if (shift < 32) {
        value = (value | ((byte & 0x7f) << shift)) >>> 0;
      }
      if ((byte & 0x80) === 0) return value;
    }
    return null;
  }

  next(): ProtobufField | null {
    const key = this.readVarint();
    if (key === null) return null;
    const value = this.readVarint();
    if (value === null) return null;
    const fieldNumber = key >>> 3;
    const wireType = key & 7;
    if (wireType === 0) {
      return { number: fieldNumber, value, data: null };
    }
    if (wireType !== 2 || value > this.bytes.length - this.offset) {
      return null;
    }
    const data = this.bytes.subarray(this.offset, this.offset + value);
    this.offset += value;
    return { number: fieldNumber, value, data };
  }
}

function buildFrameHeader(payload: Uint8Array): Uint8Array {
  const length = payload.byteLength;
  if (length > FRAME_LENGTH_MAX) {
    throw new Error('Munbyn-BLE-Frame überschreitet die maximale Nutzdatenlänge.');
  }
  const header = new Uint8Array(FRAME_HEADER_BYTES);
  header[0] = FRAME_START;
  header[1] = length & 0xff;
  header[2] = (length >> 8) & 0x3f;
  let checksum = header[0] ^ header[1] ^ header[2];
  header[2] |= (checksum & 0x0c) << 4;
  header[3] = (checksum >> 4) & 0x03;
  for (const byte of payload) checksum ^= byte;
  header[3] |= checksum & 0xfc;
  return header;
}

function wrapFrame(payload: Uint8Array): Uint8Array {
  const header = buildFrameHeader(payload);
  const frame = new Uint8Array(FRAME_HEADER_BYTES + payload.byteLength);
  frame.set(header, 0);
  frame.set(payload, FRAME_HEADER_BYTES);
  return frame;
}

function sectionBytes(image: MunbynLabelRaster): number {
  return MUNBYN_SECTION_BYTES - (MUNBYN_SECTION_BYTES % image.width);
}

function sectionLength(image: MunbynLabelRaster, section: number): number {
  const perSection = sectionBytes(image);
  const from = section * perSection;
  if (from >= image.pixels.byteLength) return 0;
  return Math.min(perSection, image.pixels.byteLength - from);
}

export function munbynSectionCount(image: MunbynLabelRaster): number {
  const perSection = sectionBytes(image);
  return Math.ceil(image.pixels.byteLength / perSection);
}

export function munbynPacketCount(image: MunbynLabelRaster, section: number): number {
  return Math.ceil(sectionLength(image, section) / MUNBYN_PACKET_BYTES);
}

/**
 * Konvertiert RGBA-Pixel in ein 1-Bit-Munbyn-Raster (MSB zuerst, 1 = schwarz, 0 = weiß)
 * und zentriert schmalere Etiketten bei Bedarf in der 832-Dot-Druckkopfzeile.
 */
export function rgbaToMunbynRaster(
  rgba: Uint8ClampedArray,
  sourceWidthDots: number,
  heightDots: number,
  options: { readonly headWidthDots?: number; readonly threshold?: number } = {},
): MunbynLabelRaster {
  const headWidth = options.headWidthDots ?? MUNBYN_HEAD_WIDTH_DOTS;
  if (
    sourceWidthDots <= 0 ||
    heightDots <= 0 ||
    headWidth <= 0 ||
    headWidth % 8 !== 0 ||
    rgba.length < sourceWidthDots * heightDots * 4
  ) {
    throw new Error('Ungültige Rasterdaten für den Munbyn-Bluetooth-Druck.');
  }

  const threshold = options.threshold ?? DEFAULT_THRESHOLD;
  const rowBytes = headWidth / 8;
  const pixels = new Uint8Array(rowBytes * heightDots);
  const offsetX = Math.floor((headWidth - sourceWidthDots) / 2);

  for (let y = 0; y < heightDots; y++) {
    const rowByteStart = y * rowBytes;
    const rowPixelStart = y * sourceWidthDots * 4;
    for (let sx = 0; sx < sourceWidthDots; sx++) {
      const tx = sx + offsetX;
      if (tx < 0 || tx >= headWidth) continue;
      const offset = rowPixelStart + sx * 4;
      const alpha = rgba[offset + 3] ?? 255;
      const blend = alpha / 255;
      const r = rgba[offset] ?? 255;
      const g = rgba[offset + 1] ?? 255;
      const b = rgba[offset + 2] ?? 255;
      const luminance = (0.299 * r + 0.587 * g + 0.114 * b) * blend + 255 * (1 - blend);
      if (luminance < threshold) {
        pixels[rowByteStart + (tx >> 3)] |= 0x80 >> (tx & 7);
      }
    }
  }

  return { width: headWidth, height: heightDots, rowBytes, pixels };
}

export function buildMunbynPrintFrame(
  image: MunbynLabelRaster,
  section: number,
  packet: number,
): Uint8Array {
  const packets = munbynPacketCount(image, section);
  if (packet < 0 || packet >= packets) {
    throw new Error('Ungültiger Munbyn-Paketindex.');
  }
  const perSection = sectionBytes(image);
  const secLen = sectionLength(image, section);
  const from = packet * MUNBYN_PACKET_BYTES;
  const chunkLen = Math.min(MUNBYN_PACKET_BYTES, secLen - from);
  const sliceStart = section * perSection + from;
  const chunk = image.pixels.subarray(sliceStart, sliceStart + chunkLen);

  const printMsg = new ProtobufWriter();
  printMsg.number(PRINT_PAGE, 1);
  printMsg.bytes(PRINT_IMAGE, chunk);
  printMsg.sint(PRINT_IMAGE_LENGTH, image.pixels.byteLength);
  printMsg.number(PRINT_PACKETS, packets);
  printMsg.number(PRINT_PACKET, packet + 1);
  if (packet === 0) {
    printMsg.number(PRINT_WIDTH_MM, Math.floor(image.width / MUNBYN_DOTS_PER_MM));
  }
  printMsg.number(PRINT_SECTIONS, munbynSectionCount(image));
  printMsg.sint(PRINT_SECTION_LENGTH, secLen);
  printMsg.number(PRINT_SECTION, section + 1);

  const wrapper = new ProtobufWriter();
  wrapper.number(MSG_EVENT, EVENT_PRINT);
  wrapper.bytes(MSG_SEND_DATA, printMsg.toUint8Array());
  return wrapFrame(wrapper.toUint8Array());
}

export function buildMunbynStatusFrame(): Uint8Array {
  // Auf 128 Bytes aufgefüllt, damit der Drucker eventuelle Reste eines abgebrochenen Frames verwirft.
  const padding = new Uint8Array(MUNBYN_STATUS_FRAME_BYTES - FRAME_HEADER_BYTES - 4);
  const wrapper = new ProtobufWriter();
  wrapper.number(MSG_EVENT, EVENT_INFO);
  wrapper.bytes(MSG_SEND_DATA, padding);
  return wrapFrame(wrapper.toUint8Array());
}

export function buildMunbynCancelFrame(): Uint8Array {
  const wrapper = new ProtobufWriter();
  wrapper.number(MSG_EVENT, EVENT_CANCEL);
  return wrapFrame(wrapper.toUint8Array());
}

export function buildMunbynEndFrame(): Uint8Array {
  const wrapper = new ProtobufWriter();
  wrapper.number(MSG_EVENT, EVENT_END);
  return wrapFrame(wrapper.toUint8Array());
}

function readDecimalDigits(bytes: Uint8Array): number | null {
  if (bytes.length < 1 || bytes.length > 3) return null;
  let value = 0;
  for (const byte of bytes) {
    if (byte < 0x30 || byte > 0x39) return null;
    value = value * 10 + (byte - 0x30);
  }
  return value;
}

export function parseMunbynReport(data: Uint8Array): MunbynReport {
  let sectionTaken = false;
  let cancelled = false;
  let statusKnown = false;
  let failed = false;
  let status = 0;

  const takeStatus = (bits: number) => {
    status |= bits;
    if ((bits & MUNBYN_STATUS_ERRORS) !== 0) failed = true;
  };

  let offset = 0;
  while (data.length - offset >= FRAME_HEADER_BYTES && data[offset] === FRAME_START) {
    const length = data[offset + 1]! | ((data[offset + 2]! & 0x3f) << 8);
    if (length > data.length - offset - FRAME_HEADER_BYTES) break;

    const payloadStart = offset + FRAME_HEADER_BYTES;
    const payload = data.subarray(payloadStart, payloadStart + length);
    const expectedHeader = buildFrameHeader(payload);
    let headerValid = true;
    for (let i = 0; i < FRAME_HEADER_BYTES; i++) {
      if (expectedHeader[i] !== data[offset + i]) {
        headerValid = false;
        break;
      }
    }
    if (!headerValid) break;

    let event = 0;
    let replyCode = 0;
    let replyData: Uint8Array | null = null;
    const outer = new ProtobufReader(payload);
    for (let field = outer.next(); field; field = outer.next()) {
      if (field.number === MSG_EVENT && !field.data) event = field.value;
      else if (field.number === MSG_REPLY_CODE && !field.data) replyCode = field.value;
      else if (field.number === MSG_REPLY_DATA && field.data) replyData = field.data;
    }

    if ((event === EVENT_PRINT || event === EVENT_CANCEL) && replyCode !== CODE_OK) {
      failed = true;
    }
    if (event === EVENT_CANCEL && replyCode === CODE_OK) {
      cancelled = true;
    }
    if (event === EVENT_INFO && replyData) {
      const infoReader = new ProtobufReader(replyData);
      for (let field = infoReader.next(); field; field = infoReader.next()) {
        if (field.number !== INFO_STATUS || !field.data) continue;
        const parsed = readDecimalDigits(field.data);
        if (parsed !== null) {
          statusKnown = true;
          takeStatus(parsed);
        }
      }
    }
    if (event === EVENT_REPORT && replyData) {
      let code = 0;
      let infoValue: number | null = null;
      const codeReader = new ProtobufReader(replyData);
      for (let field = codeReader.next(); field; field = codeReader.next()) {
        if (field.number === CODE_CODE && !field.data) code = field.value;
        else if (field.number === CODE_INFO && field.data) {
          infoValue = readDecimalDigits(field.data);
        }
      }
      if (infoValue !== null) {
        if (code === REPORT_SECTION && infoValue === SECTION_TAKEN) sectionTaken = true;
        if (code === REPORT_STATUS) takeStatus(infoValue);
        if (code === REPORT_STOPPED && infoValue === PRINT_STOPPED) failed = true;
      }
    }

    offset = payloadStart + length;
  }

  return { sectionTaken, cancelled, statusKnown, failed, status };
}

export function describeMunbynStatusError(status: number): string {
  if (status & 0x02) return 'Der Drucker meldet: Kein Etikettenpapier eingelegt.';
  if (status & 0x08) return 'Der Drucker meldet: Deckel ist offen.';
  if (status & 0x10) return 'Der Drucker meldet: Papierstau.';
  if (status & 0x20) return 'Der Drucker meldet: Druckkopf ist überhitzt.';
  if (status & 0x04)
    return 'Der Drucker meldet: Puffer ist voll. Bitte kurz warten und erneut drucken.';
  return `Der Munbyn-Drucker hat einen Fehler gemeldet (Status 0x${status.toString(16)}).`;
}
