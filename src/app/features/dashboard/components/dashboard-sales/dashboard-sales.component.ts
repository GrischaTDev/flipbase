import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { LucideChevronRight } from '@lucide/angular';
import type { DashboardSaleRow } from '../../../../core/models/flipbase.models';
import { firstSaleImagePath } from '../../../../core/utils/sale-image';
import { MediaService } from '../../../../core/services/media.service';
import { SalesService } from '../../../../core/services/sales.service';
import { SalePlatformsService } from '../../../../core/services/sale-platforms.service';
import { FulfillmentService } from '../../../../core/services/fulfillment.service';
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
  readonly costsReady = input.required<boolean>();
  private readonly sales = inject(SalesService);
  private readonly fulfillment = inject(FulfillmentService);
  readonly media = inject(MediaService);
  readonly platforms = inject(SalePlatformsService);
  readonly arrow = LucideChevronRight;
  readonly items = computed(() =>
    this.rows().map((row) => {
      const sale = this.sales.sales().find((s) => s.id === row.saleId);
      const orders = this.fulfillment
        .orders()
        .filter((o) => o.sale_id === row.saleId && o.workspace_id === sale?.workspace_id);
      const status =
        orders.length && orders.every((o) => o.status === orders[0].status)
          ? orders[0].status
          : null;
      return {
        row,
        path: sale ? firstSaleImagePath(sale) : null,
        label: status ? shippingLabels[status] : 'Verkauft',
        status,
      };
    }),
  );
}
