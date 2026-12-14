import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  input,
  viewChild,
} from '@angular/core';
import { BarcodeFormat, EncodeHintType, QRCodeWriter } from '@zxing/library';
import JsBarcode from 'jsbarcode';

@Component({
  selector: 'app-barcode',
  templateUrl: './barcode.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BarcodeComponent {
  readonly value = input.required<string>();
  readonly height = input(28);
  readonly format = input<'code128' | 'qr'>('code128');
  private readonly bars = viewChild<ElementRef<SVGElement>>('bars');

  protected readonly qr = computed(() => {
    if (this.format() !== 'qr' || !this.value()) return null;
    try {
      // Die Matrix enthält schon die weiße Ruhezone. Ein einziger SVG-Pfad
      // erhält beim Drucken auch in kleinen Etiketten die scharfen Kanten.
      const matrix = new QRCodeWriter().encode(
        this.value(),
        BarcodeFormat.QR_CODE,
        0,
        0,
        new Map([[EncodeHintType.CHARACTER_SET, 'UTF-8']]),
      );
      const size = matrix.getWidth();
      let path = '';
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (matrix.get(x, y)) path += `M${x} ${y}h1v1h-1z`;
        }
      }
      return { viewBox: `0 0 ${size} ${size}`, path };
    } catch {
      return null;
    }
  });

  constructor() {
    effect(() => {
      const svg = this.bars()?.nativeElement;
      if (!svg) return;
      svg.replaceChildren();
      if (!this.value()) return;
      try {
        JsBarcode(svg, this.value(), {
          format: 'CODE128',
          displayValue: false,
          height: this.height(),
          width: 1.4,
          margin: 0,
          marginLeft: 14,
          marginRight: 14,
          background: 'white',
          lineColor: 'black',
        });
      } catch {
        // Nicht kodierbare Nummern bleiben auf dem Etikett als Text lesbar.
        svg.replaceChildren();
      }
    });
  }
}
