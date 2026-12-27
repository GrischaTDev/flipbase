import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { StoredImagePreviewDirective } from '../../../../../../shared/directives/stored-image-preview.directive';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import {
  isAiMediaSource,
  mediaSourceBadgeLabel,
  vintedMediaPreview,
  type VintedMediaAsset,
} from '../../models/vinted-media-library';

@Component({
  selector: 'app-vinted-media-preview',
  imports: [BadgeComponent, StoredImagePreviewDirective],
  templateUrl: './vinted-media-preview.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative block aspect-[3/4] bg-fb-subtle' },
})
export class VintedMediaPreviewComponent {
  readonly item = input.required<VintedMediaAsset>();
  protected readonly preview = vintedMediaPreview;
  protected readonly label = computed(() => mediaSourceBadgeLabel(this.item().source));
  protected readonly tone = computed(() =>
    isAiMediaSource(this.item().source) ? 'brand' : 'neutral',
  );
}
