import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import {
  LucideAlertCircle,
  LucideCheck,
  LucideDynamicIcon,
  LucideMaximize2,
  LucideSparkles,
  LucideX,
} from '@lucide/angular';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';

/** Stand eines Fotos innerhalb einer KI-Bearbeitung. */
export interface VintedPhotoResultTile {
  readonly key: string;
  readonly label: string;
  readonly index: number;
  readonly originalPreviewUrl: string | null;
  readonly resultPreviewUrl: string | null;
  readonly status: 'queued' | 'processing' | 'done' | 'failed' | 'skipped';
  readonly included: boolean;
  readonly canToggle: boolean;
}

/** Fortschritt und Ergebnisse einer KI-Bearbeitung, je Foto eine Kachel. */
@Component({
  selector: 'app-vinted-photo-result-tiles',
  imports: [ButtonComponent, LucideDynamicIcon],
  templateUrl: './vinted-photo-result-tiles.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class VintedPhotoResultTilesComponent {
  readonly tiles = input.required<readonly VintedPhotoResultTile[]>();
  /** Ergebnisse auswählen und Fehlgeschlagenes wiederholen statt Fortschritt zeigen. */
  readonly reviewing = input(false);
  readonly resultDescription = input('fertig');
  readonly retryDisabled = input(false);
  readonly opened = output<VintedPhotoResultTile>();
  readonly toggled = output<string>();
  readonly retried = output<string>();

  protected readonly icons = {
    generate: LucideSparkles,
    accept: LucideCheck,
    exclude: LucideX,
    failed: LucideAlertCircle,
    expand: LucideMaximize2,
  };
}
