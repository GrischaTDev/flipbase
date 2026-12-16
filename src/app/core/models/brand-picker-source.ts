import type { Signal } from '@angular/core';
import type { Brand } from './product-category.models';

/** Das Fachformular stellt die Marken des Kontos und die erlaubten Aktionen bereit. */
export interface BrandPickerSource {
  readonly loading: Signal<boolean>;
  readonly loadError: Signal<Error | null>;
  search(term: string): readonly Brand[];
  findById(id: string): Brand | null;
  findByName(name: string): Brand | null;
  ensureLoaded(): Promise<void>;
  reload(): Promise<void>;
  create(name: string): Promise<{ readonly data: Brand | null; readonly error: Error | null }>;
}
