import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { AiFeatureBandComponent } from '../../../../shared/components/ai-feature-band/ai-feature-band.component';

@Component({
  selector: 'app-vinted-photo-studio-launcher',
  imports: [CardComponent, AiFeatureBandComponent],
  templateUrl: './vinted-photo-studio-launcher.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block', 'data-photo-studio-opener': '' },
})
export class VintedPhotoStudioLauncherComponent {
  readonly photoCount = input.required<number>();
  readonly replacementCount = input(0);
  readonly hasEdits = input(false);
  readonly disabled = input(false);
  readonly opened = output<void>();
}
