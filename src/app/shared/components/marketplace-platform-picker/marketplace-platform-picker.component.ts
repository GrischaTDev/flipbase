import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { NgOptimizedImage } from '@angular/common';
import {
  LucideCheck,
  LucideChevronRight,
  LucideCircleHelp,
  LucideDynamicIcon,
} from '@lucide/angular';
import type { MarketplaceId } from '../../../core/services/marketplace-settings.service';
import {
  marketplacePlatformAppearance,
  marketplacePlatformLabel,
} from '../../models/marketplace-platform';

/**
 * Auswahl der Marktplätze: große Kacheln, Liste oder kompakte Chips in einer
 * Werkzeugleiste (etwa im Bildoptimierer, mit Zusatzangabe und Hilfeknopf).
 */
@Component({
  selector: 'app-marketplace-platform-picker',
  imports: [NgOptimizedImage, LucideDynamicIcon],
  templateUrl: './marketplace-platform-picker.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MarketplacePlatformPickerComponent {
  readonly selectionMode = input<'toggle' | 'navigate'>('toggle');
  readonly presentation = input<'tiles' | 'list' | 'chips'>('tiles');
  readonly platforms = input.required<readonly MarketplaceId[]>();
  readonly selectedPlatforms = input.required<readonly MarketplaceId[]>();
  readonly disabledPlatforms = input<readonly MarketplaceId[]>([]);
  readonly disabled = input(false);
  /** Nur Chips: sichtbare Beschriftung vor der Gruppe. */
  readonly groupLabel = input('');
  /** Zugänglicher Name der Chip-Gruppe. */
  readonly ariaLabel = input('');
  /** Nur Chips: kurze Zusatzangabe je Plattform, etwa das Bildformat. */
  readonly details = input<Partial<Readonly<Record<MarketplaceId, string>>>>({});
  /** Nur Chips: zeigt je Plattform einen Hilfeknopf. */
  readonly helpAvailable = input(false);
  readonly platformSelected = output<MarketplaceId>();
  readonly helpRequested = output<MarketplaceId>();
  readonly appearance = marketplacePlatformAppearance;
  readonly label = marketplacePlatformLabel;
  readonly checkIcon = LucideCheck;
  readonly nextIcon = LucideChevronRight;
  readonly helpIcon = LucideCircleHelp;

  select(platform: MarketplaceId): void {
    if (!this.disabled() && !this.disabledPlatforms().includes(platform))
      this.platformSelected.emit(platform);
  }
}
