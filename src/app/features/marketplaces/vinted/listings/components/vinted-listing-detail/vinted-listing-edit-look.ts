import { computed, signal, type Signal } from '@angular/core';
import type { ProductImageDraft } from '../../../../../../core/models/product-media.models';
import type { MarketplaceEntry } from '../../../../shared/models/marketplace-read.models';
import {
  openedPhotoSeriesLook,
  type VintedPhotoSeriesLook,
} from '../../../photos/models/vinted-photo-series-look';
import { photosWithEditedLook } from '../../../photos/services/vinted-listing-photo-edit.service';

/** Optik der geöffneten Bearbeitung neben der zuletzt für dieses Inserat gespeicherten. */
export class VintedListingEditLook {
  /** `null`, solange die gespeicherte Optik gilt. */
  readonly edited = signal<VintedPhotoSeriesLook | null>(null);

  constructor(
    private readonly listing: {
      readonly entry: Signal<MarketplaceEntry | null>;
      readonly photos: Signal<readonly string[]>;
      readonly cropped: Signal<Readonly<Record<string, ProductImageDraft>>>;
    },
  ) {}

  /** Importierte Vinted-Fotos sind bereits fertig und beginnen ohne Einstellungen. */
  readonly saved = computed(() =>
    openedPhotoSeriesLook(
      this.listing.photos()[0]?.startsWith('fb:')
        ? this.listing.entry()?.localPhotoOptions
        : undefined,
    ),
  );
  readonly current = computed(() => this.edited() ?? this.saved());

  /** Ein neuer Ausschnitt ersetzt auch den bisherigen KI-Hintergrund. */
  readonly backgroundReplacements = computed<Readonly<Record<string, string>>>(() => {
    const saved = this.listing.entry()?.localPhotoOptions?.backgroundReplacements ?? {};
    const cropped = this.listing.cropped();
    return Object.fromEntries(
      this.listing.photos().flatMap((key) => {
        const replacement = saved[key.slice(3)];
        return replacement && !cropped[key] ? [[key, replacement]] : [];
      }),
    );
  });

  readonly changed = computed(() => {
    const entry = this.listing.entry();
    return (
      !!entry &&
      this.edited() !== null &&
      photosWithEditedLook({
        entry,
        desired: this.listing.photos(),
        cropped: this.listing.cropped(),
        savedLook: this.saved(),
        look: this.current(),
      }).length > 0
    );
  });
}
