import { Directive, ElementRef, computed, effect, inject, input, signal } from '@angular/core';
import {
  vintedShippingLabelTypeLabel,
  type VintedShippingLabel,
} from '../../models/vinted-shipping-label';
import { VintedShippingLabelStore } from '../../services/vinted-shipping-label.store';

@Directive({ selector: '[appShippingLabelFormat]', exportAs: 'shippingLabelFormat' })
export class ShippingLabelFormatDirective {
  readonly appShippingLabelFormat = input.required<VintedShippingLabel | undefined>();
  private readonly labels = inject(VintedShippingLabelStore);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly detected = signal<VintedShippingLabel | null>(null);
  readonly format = computed(() => {
    const file = this.appShippingLabelFormat();
    if (!file) return '';
    const detected = this.detected();
    return !file.labelType &&
      (this.labels.isKnownQrCode(file) ||
        (detected?.workspaceId === file.workspaceId &&
          detected.storagePath === file.storagePath &&
          detected.fetchedAt === file.fetchedAt))
      ? 'QR-Code'
      : vintedShippingLabelTypeLabel(file);
  });

  constructor() {
    // Nur sichtbare Dateien ohne Formatangabe prüfen, auch in langen Archiven.
    effect((onCleanup) => {
      const file = this.appShippingLabelFormat();
      if (!file || file.labelType || file.mimeType !== 'application/pdf') return;
      if (this.labels.isKnownQrCode(file)) return;
      let active = true;
      const inspect = () =>
        void this.labels.hasQrCode(file).then((qr) => {
          if (active && qr) this.detected.set(file);
        });
      if (typeof IntersectionObserver === 'undefined') {
        inspect();
        onCleanup(() => {
          active = false;
        });
        return;
      }
      const observer = new IntersectionObserver((entries) => {
        if (active && entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          inspect();
        }
      });
      observer.observe(this.host.nativeElement);
      onCleanup(() => {
        active = false;
        observer.disconnect();
      });
    });
  }
}
