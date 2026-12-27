import { PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import { BinaryBitmap, HybridBinarizer, QRCodeReader, RGBLuminanceSource } from '@zxing/library';

// Ein Vinted-Paketschein kann ein einzelnes QR-Bild mit Abgabehinweisen enthalten.
// Kleine Zusatzcodes auf Adressetiketten sind kein Beleg für einen digitalen Schein.
export async function hasShippingQrCode(pdf: ArrayBuffer): Promise<boolean> {
  const document = await PDFDocument.load(pdf, { updateMetadata: false });
  if (document.getPageCount() !== 1) return false;
  const images = document.context
    .enumerateIndirectObjects()
    .map(([, object]) => object)
    .filter(
      (object): object is PDFRawStream =>
        object instanceof PDFRawStream &&
        object.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'),
    );
  if (images.length !== 1) return false;
  const image = images[0];
  const number = (key: string) =>
    image.dict.lookupMaybe(PDFName.of(key), PDFNumber)?.asNumber() ?? 0;
  const width = number('Width'),
    height = number('Height');
  const color = image.dict.get(PDFName.of('ColorSpace'));
  const channels =
    color === PDFName.of('DeviceRGB') ? 3 : color === PDFName.of('DeviceGray') ? 1 : 0;
  if (
    !channels ||
    number('BitsPerComponent') !== 8 ||
    image.dict.get(PDFName.of('Filter')) !== PDFName.of('FlateDecode') ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    Math.min(width, height) < 64 ||
    Math.max(width, height) > 2048 ||
    Math.min(width, height) < 0.75 * Math.max(width, height)
  )
    return false;

  // Die maximale Bildgröße auch während des Entpackens begrenzen.
  const pixels = new Uint8Array((width * channels + 1) * height);
  const reader = new Blob([new Uint8Array(image.contents)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate'))
    .getReader();
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > pixels.length) return false;
      pixels.set(value, length);
      length += value.length;
    }
  } finally {
    await reader.cancel();
  }
  const stride = length / height;
  const prefix = stride - width * channels;
  if (prefix !== 0 && prefix !== 1) return false;
  const gray = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    // RGB/Grau ohne Vorhersage oder mit PNG-Zeilenfilter 0.
    if (prefix && pixels[y * stride] !== 0) return false;
    for (let x = 0; x < width; x++)
      gray[y * width + x] = pixels[y * stride + prefix + x * channels];
  }
  const bitmap = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(gray, width, height)));
  try {
    const points = new QRCodeReader().decode(bitmap).getResultPoints();
    const xs = points.map((p) => p.getX()),
      ys = points.map((p) => p.getY());
    // Der Abstand der drei Suchmuster ist kleiner als die Kantenlänge des Codes.
    return (
      Math.max(...xs) - Math.min(...xs) > width * 0.4 &&
      Math.max(...ys) - Math.min(...ys) > height * 0.4
    );
  } catch {
    return false;
  }
}
