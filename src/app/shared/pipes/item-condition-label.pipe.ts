import { Pipe, PipeTransform } from '@angular/core';
import { PRODUCT_CONDITIONS } from '../../core/config/product-conditions';

@Pipe({ name: 'itemConditionLabel' })
export class ItemConditionLabelPipe implements PipeTransform {
  transform(value: string | null | undefined, format: 'default' | 'label' = 'default'): string {
    if (format === 'label') {
      if (!value) return 'Gebraucht';
      if (value === 'new') return 'Neu (OVP)';
      if (value === 'defective') return 'Defekt';
    }
    if (!value) return '';
    // Ältere Belege können schon eine ausgeschriebene Zustandsangabe enthalten.
    if (value === 'good') return 'Gut';
    if (value === 'acceptable') return 'Akzeptabel';
    return PRODUCT_CONDITIONS.find((condition) => condition.value === value)?.label ?? value;
  }
}
