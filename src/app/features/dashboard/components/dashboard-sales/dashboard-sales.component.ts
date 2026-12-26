import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { LucideChevronRight } from '@lucide/angular';
import type { DashboardSaleRow } from '../../../../core/models/flipbase.models';
import { MediaService } from '../../../../core/services/media.service';
import { SalePlatformsService } from '../../../../core/services/sale-platforms.service';
import { ProductThumbnailComponent } from '../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { MarketplacePlatformIdentityComponent } from '../../../../shared/components/marketplace-platform-identity/marketplace-platform-identity.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';

const shippingLabels = {
  ready_to_pack: 'Zu packen',
  label_printed: 'Etikett erstellt',
  shipped: 'Versendet',
  delivered: 'Zugestellt',
};
@Component({
  selector: 'app-dashboard-sales',
  imports: [
    CurrencyPipe,
    DatePipe,
    ButtonComponent,
    BadgeComponent,
    MarketplacePlatformIdentityComponent,
    ProductThumbnailComponent,
  ],
  templateUrl: './dashboard-sales.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardSalesComponent {
  readonly rows = input.required<readonly DashboardSaleRow[]>();
  readonly media = inject(MediaService);
  readonly platforms = inject(SalePlatformsService);
  readonly arrow = LucideChevronRight;
  readonly items = computed(() =>
    this.rows().map((row) => ({
      row,
      label: row.shippingStatus ? shippingLabels[row.shippingStatus] : 'Verkauft',
    })),
  );
}
