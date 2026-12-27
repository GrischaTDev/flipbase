import { VintedShippingSettingsComponent } from './vinted-shipping-settings.component';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { MarketplaceAccountStore } from '../../services/marketplace-account.store';
import { VintedFavoriteSettingsComponent } from '../../../messages/components/vinted-favorite-settings/vinted-favorite-settings.component';
import { VintedMessageSettingsComponent } from '../../../messages/components/vinted-message-settings/vinted-message-settings.component';

@Component({
  selector: 'app-vinted-settings',
  imports: [
    VintedShippingSettingsComponent,
    CardComponent,
    VintedFavoriteSettingsComponent,
    VintedMessageSettingsComponent,
  ],
  templateUrl: './vinted-settings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block w-full max-w-2xl' },
})
export class VintedSettingsComponent {
  private readonly accounts = inject(MarketplaceAccountStore);
  private readonly workspace = inject(WorkspaceService);
  readonly scope = computed(() => {
    const workspaceId = this.workspace.currentWorkspace()?.id;
    return this.accounts.canManage() && workspaceId ? { workspaceId } : null;
  });
}
