import { ChangeDetectionStrategy, Component } from '@angular/core';
import {
  LucideArrowUpRight,
  LucideBot,
  LucideCheck,
  LucideDynamicIcon,
  LucideHeart,
  LucidePanelsTopLeft,
  LucideSlidersHorizontal,
} from '@lucide/angular';
import { BadgeComponent } from '../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { CardComponent } from '../../shared/components/card/card.component';
import { LockedFeatureBadgeComponent } from '../../shared/components/locked-feature-badge/locked-feature-badge.component';
import { ProductThumbnailComponent } from '../../shared/components/product-thumbnail/product-thumbnail.component';
import { OfferHeaderComponent } from './components/offer-header.component';

@Component({
  selector: 'app-sniper-offer',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    LockedFeatureBadgeComponent,
    LucideDynamicIcon,
    OfferHeaderComponent,
    ProductThumbnailComponent,
  ],
  templateUrl: './sniper-offer.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class SniperOfferComponent {
  protected readonly icons = {
    arrow: LucideArrowUpRight,
    bot: LucideBot,
    check: LucideCheck,
    heart: LucideHeart,
  };

  protected readonly features = [
    {
      icon: LucideSlidersHorizontal,
      title: 'Deine Filter',
      description: 'Suche nach Marke, Größe, Zustand und Preis.',
    },
    {
      icon: LucidePanelsTopLeft,
      title: 'Mehrere Feeds',
      description: 'Behalte mehrere Suchen nebeneinander im Blick.',
    },
    {
      icon: LucideHeart,
      title: 'Deine Favoriten',
      description: 'Merke dir Artikel und öffne sie direkt auf Vinted.',
    },
  ] as const;

  protected readonly previewItems = [
    { title: 'Carhartt Fleece', detail: 'Größe L · Sehr gut', price: '34,00 €' },
    { title: 'Nike Vintage Sweatshirt', detail: 'Größe M · Sehr gut', price: '28,00 €' },
    { title: 'adidas Trainingsjacke', detail: 'Größe L · Gut', price: '22,00 €' },
  ] as const;
}
