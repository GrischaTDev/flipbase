import { BarcodeFormat, QRCodeWriter } from '@zxing/library';
import { PDFDocument } from 'pdf-lib';
import { expect, it } from 'vitest';
import { hasShippingQrCode } from './vinted-label-pdf';

async function shippingPdf(codeSize: number) {
  const size = 240;
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  const code = new QRCodeWriter().encode(
    'Testsendung',
    BarcodeFormat.QR_CODE,
    codeSize,
    codeSize,
    new Map(),
  );
  const stride = 1 + 3 * size;
  const pixels = new Uint8Array(stride * (size + 20)).fill(255);
  for (let y = 0; y < size + 20; y++) {
    pixels[y * stride] = 0;
    for (let x = 0; x < codeSize; x++) {
      const offset = y * stride + 1 + 3 * x;
      if (y < codeSize && code.get(x, y)) pixels.fill(0, offset, offset + 3);
    }
  }
  const image = pdf.context.flateStream(pixels, {
    Type: 'XObject',
    Subtype: 'Image',
    Width: size,
    Height: size + 20,
    BitsPerComponent: 8,
    ColorSpace: 'DeviceRGB',
    DecodeParms: { Predictor: 15, Colors: 3, Columns: size, BitsPerComponent: 8 },
  });
  page.node.newXObject('Label', pdf.context.register(image));
  return new Uint8Array(await pdf.save()).buffer;
}

it('erkennt einen QR-Schein in einer PDF mit zusätzlichem Platz für Hinweise', async () => {
  expect(await hasShippingQrCode(await shippingPdf(240))).toBe(true);
});
it('wertet einen kleinen Zusatzcode auf einem Etikett nicht als QR-Schein', async () => {
  expect(await hasShippingQrCode(await shippingPdf(90))).toBe(false);
});
