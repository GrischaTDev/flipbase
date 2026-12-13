import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import {
  LucideBot,
  LucideCheck,
  LucideDynamicIcon,
  LucideExternalLink,
  LucideHeart,
  LucidePanelsTopLeft,
  LucidePause,
  LucidePlay,
  LucideSlidersHorizontal,
} from '@lucide/angular';
import { PremiumEffectMotionService } from '../../core/services/premium-effect-motion.service';
import { BadgeComponent } from '../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { CardComponent } from '../../shared/components/card/card.component';
import { ProductThumbnailComponent } from '../../shared/components/product-thumbnail/product-thumbnail.component';
import { OfferHeaderComponent } from './components/offer-header.component';

@Component({
  selector: 'app-sniper-offer',
  imports: [
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    LucideDynamicIcon,
    OfferHeaderComponent,
    ProductThumbnailComponent,
  ],
  templateUrl: './sniper-offer.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class SniperOfferComponent {
  protected readonly motion = inject(PremiumEffectMotionService);
  protected readonly icons = {
    bot: LucideBot,
    check: LucideCheck,
    external: LucideExternalLink,
    heart: LucideHeart,
    pause: LucidePause,
    play: LucidePlay,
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
    {
      title: 'Carhartt Fleece',
      brand: 'Carhartt',
      size: 'L',
      condition: 'Sehr gut',
      price: '34,00 €',
      discovered: 'vor 12 Sek.',
    },
    {
      title: 'Nike Vintage Sweatshirt',
      brand: 'Nike',
      size: 'M',
      condition: 'Sehr gut',
      price: '28,00 €',
      discovered: 'vor 28 Sek.',
    },
    {
      title: 'adidas Trainingsjacke',
      brand: 'adidas',
      size: 'L',
      condition: 'Gut',
      price: '22,00 €',
      discovered: 'vor 45 Sek.',
    },
  ] as const;
}
