import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import {
  LucideBookOpen as BookOpen,
  LucideCamera as Camera,
  LucideCircleCheck as CircleCheck,
  LucideExternalLink as ExternalLink,
  LucideLightbulb as Lightbulb,
  LucideScanLine as ScanLine,
  LucideSun as Sun,
  LucideDynamicIcon,
} from '@lucide/angular';
import { PhotoGuideTab, PhotoGuideState } from '../../services/photo-guide-state';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';

import {
  SegmentedChoiceComponent,
  type SegmentedChoiceOption,
} from '../../../../shared/components/segmented-choice/segmented-choice.component';
@Component({
  selector: 'app-photo-guide',
  imports: [SegmentedChoiceComponent, LucideDynamicIcon, BadgeComponent, ModalShellComponent],
  templateUrl: './photo-guide.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PhotoGuideComponent {
  readonly state = input.required<PhotoGuideState>();
  readonly closed = output<void>();
  readonly tabOptions: readonly SegmentedChoiceOption<PhotoGuideTab>[] = [
    { value: 'aufnehmen', label: 'Fotos aufnehmen' },
    { value: 'ebay', label: 'eBay' },
    { value: 'kleinanzeigen', label: 'Kleinanzeigen' },
    { value: 'vinted', label: 'Vinted' },
  ];

  readonly bookIcon = BookOpen;
  readonly cameraIcon = Camera;
  readonly checkIcon = CircleCheck;
  readonly externalLinkIcon = ExternalLink;
  readonly lightbulbIcon = Lightbulb;
  readonly scanIcon = ScanLine;
  readonly sunIcon = Sun;
}
