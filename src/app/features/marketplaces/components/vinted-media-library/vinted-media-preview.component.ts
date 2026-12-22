import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  effect,
  inject,
  type WritableSignal,
} from '@angular/core';
import { VintedMediaLibraryService } from '../../services/vinted-media-library.service';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import {
  isAiMediaSource,
  mediaSourceBadgeLabel,
  type VintedMediaAsset,
} from '../../models/vinted-media-library';

@Component({
  selector: 'app-vinted-media-preview',
  imports: [BadgeComponent],
  templateUrl: './vinted-media-preview.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative block aspect-[3/4] bg-fb-subtle' },
})
export class VintedMediaPreviewComponent {
  readonly item = input.required<VintedMediaAsset>();
  readonly priority = input(false);
  protected readonly label = computed(() => mediaSourceBadgeLabel(this.item().source));
  protected readonly tone = computed(() =>
    isAiMediaSource(this.item().source) ? 'brand' : 'neutral',
  );
}

/** Nur gerenderte Ordnerkacheln und Bilder signieren. Die erste Reihe wartet nicht auf den Rest. */
export function watchMediaPreviews(
  items: WritableSignal<readonly VintedMediaAsset[]>,
  rendered: () => readonly VintedMediaAsset[],
): void {
  const api = inject(VintedMediaLibraryService);
  const paths = computed(() => rendered().map((item) => item.storagePath), {
    equal: (a, b) => a.length === b.length && a.every((path, index) => path === b[index]),
  });
  effect((onCleanup) => {
    const visible = paths();
    if (!visible.length) return;
    let active = true;
    onCleanup(() => (active = false));
    async function sign(batch: readonly string[]) {
      if (!batch.length || !active) return;
      const urls = await api.previewUrls(batch);
      if (!active || !urls.size) return;
      items.update((current) =>
        current.map((item) => {
          const previewUrl = urls.get(item.storagePath);
          return previewUrl && previewUrl !== item.previewUrl ? { ...item, previewUrl } : item;
        }),
      );
    }
    void sign(visible.slice(0, 12)).then(() => sign(visible.slice(12)));
  });
}
