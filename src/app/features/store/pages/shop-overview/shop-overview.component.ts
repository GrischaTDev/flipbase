import { ChangeDetectionStrategy, Component } from '@angular/core';
import { LucideArrowUpRight, LucideStore } from '@lucide/angular';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { PageHeaderComponent } from '../../../../shared/components/page-header/page-header.component';

@Component({
  selector: 'app-shop-overview',
  imports: [ButtonComponent, CardComponent, PageHeaderComponent],
  templateUrl: './shop-overview.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'grid min-w-0 gap-4' },
})
export class ShopOverviewComponent {
  protected readonly shopIcon = LucideStore;
  protected readonly openIcon = LucideArrowUpRight;
}
