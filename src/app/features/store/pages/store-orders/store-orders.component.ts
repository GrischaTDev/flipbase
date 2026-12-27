import { ChangeDetectionStrategy, Component, effect, inject } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { DataTableComponent } from '../../../../shared/components/data-table/data-table.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { StoreOrderListService } from '../../services/store-order-list.service';
import { STORE_ORDERS_PREPARED } from './preload-store-orders';

@Component({
  selector: 'app-store-orders',
  imports: [DataTableComponent, ButtonComponent, CurrencyPipe, DatePipe],
  templateUrl: './store-orders.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class StoreOrdersComponent {
  readonly orders = inject(StoreOrderListService);
  private readonly workspace = inject(WorkspaceService);
  private readonly preparedReads = inject(PreparedReadService);
  constructor() {
    effect(() => {
      const id = this.workspace.currentWorkspace()?.id;
      // Direkt vor dem Öffnen gelesen: kein zweiter Abruf.
      if (id && !this.preparedReads.take<boolean>(STORE_ORDERS_PREPARED)?.value)
        void this.orders.loadOrders(id);
    });
  }
  reload(): void {
    const id = this.workspace.currentWorkspace()?.id;
    if (id) void this.orders.loadOrders(id);
  }
}
