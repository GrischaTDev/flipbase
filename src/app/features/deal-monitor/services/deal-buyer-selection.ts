import { Injectable, computed, inject, linkedSignal, resource } from '@angular/core';
import { AuthService } from '../../../core/services/auth.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import type { SelectOption } from '../../../shared/components/custom-select/custom-select.component';
import type { MarketplaceConnection } from '../../marketplaces/shared/models/marketplace.models';
import { VintedBuyerService } from '../../marketplaces/vinted/accounts/services/vinted-buyer.service';

function accountKey(account: MarketplaceConnection): string {
  return JSON.stringify([account.connectionId, account.externalAccountId]);
}

@Injectable()
export class DealBuyerSelection {
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly api = inject(VintedBuyerService);
  readonly selectionKey = computed(() => {
    const user = this.auth.currentUser();
    const workspace = this.workspace.currentWorkspace();
    return user &&
      workspace &&
      !workspace.archived_at &&
      this.workspace.canManageMarketplaceAccounts()
      ? 'flipbase:vinted-feed:buyer:' + JSON.stringify([user.id, workspace.id])
      : undefined;
  });
  readonly accounts = resource({
    params: this.selectionKey,
    loader: () => this.api.listAccounts(),
  });
  private readonly saved = linkedSignal(() => {
    const key = this.selectionKey();
    try {
      return key ? localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  });
  private readonly available = computed(() =>
    this.selectionKey() && this.accounts.hasValue() ? this.accounts.value() : [],
  );
  readonly selected = computed(() => {
    const accounts = this.available();
    const saved = this.saved();
    // Nur ohne vorherige Wahl vorbelegen. Ein getrenntes Konto nie still ersetzen.
    return saved === null
      ? (accounts[0] ?? null)
      : (accounts.find((account) => accountKey(account) === saved) ?? null);
  });
  readonly offerStatus = linkedSignal({
    source: this.selected,
    computation: (): SelectOption['badge'] => undefined,
  });
  readonly options = computed(() =>
    this.available().map((account) => ({
      value: account.connectionId,
      label: account.displayName,
      badge: account === this.selected() ? this.offerStatus() : undefined,
    })),
  );

  select(connectionId: string | null): void {
    const key = this.selectionKey();
    const account = this.available().find((entry) => entry.connectionId === connectionId);
    if (!key || !account) return;
    const value = accountKey(account);
    this.saved.set(value);
    try {
      localStorage.setItem(key, value);
    } catch {
      // Bei gesperrtem Speicher gilt die Wahl nur für die geöffnete Seite.
    }
  }
}
