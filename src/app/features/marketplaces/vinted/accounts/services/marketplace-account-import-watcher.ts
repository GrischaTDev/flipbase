import { DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { AuthService } from '../../../../../core/services/auth.service';
import type { AccountScope } from '../../../shared/models/marketplace.models';
import { MarketplaceApiService } from '../../../shared/services/marketplace-api.service';
import { VintedInboxUnreadCountStore } from '../../messages/services/vinted-inbox-unread-count.store';
import { MarketplaceAccountSelection } from './marketplace-account-selection';

export class MarketplaceAccountImportWatcher {
  private readonly api = inject(MarketplaceApiService);
  private readonly auth = inject(AuthService);
  private readonly inbox = inject(VintedInboxUnreadCountStore);
  private disconnectImports: (() => void) | null = null;
  private readonly importChannelKey = computed(() => {
    const connection = this.selection.selectedConnection();
    return connection && this.selection.canManage()
      ? JSON.stringify([
          this.selection.contextKey(),
          connection.workspaceId,
          connection.connectionId,
        ])
      : null;
  });
  private readonly combinedImportObservers = signal(0);
  private readonly combinedImportConnectionIds = computed(() =>
    this.combinedImportObservers() && this.selection.canManage()
      ? JSON.stringify(
          this.selection
            .connections()
            .filter(
              (account) =>
                account.connectionId !== this.selection.selectedConnection()?.connectionId,
            )
            .map((account) => [
              account.workspaceId,
              account.connectionId,
              account.externalAccountId,
            ]),
        )
      : null,
  );

  constructor(
    private readonly selection: MarketplaceAccountSelection,
    refreshImportedSnapshot: (scope: AccountScope, lastSyncedAt: string | null) => Promise<void>,
    checkLatestImport: (force?: boolean) => Promise<void>,
    refreshConfirmedListing: (scope: AccountScope) => void = () => undefined,
  ) {
    effect(() => {
      const key = this.importChannelKey();
      untracked(() => {
        const connection = this.selection.selectedConnection();
        this.disconnectImports?.();
        this.disconnectImports = null;
        if (!key || !connection) return;
        const scope = this.selection.scope(connection);
        try {
          this.disconnectImports = this.api.listenAccountImports(
            scope,
            (lastSyncedAt) => {
              void refreshImportedSnapshot(scope, lastSyncedAt);
            },
            () => {
              void checkLatestImport();
            },
            () => {
              if (this.importChannelKey() !== key) return;
              this.inbox.refresh();
              void checkLatestImport(true);
            },
            () => {
              if (this.importChannelKey() === key) refreshConfirmedListing(scope);
            },
          );
        } catch {
          /* Die Kontrollabfrage bleibt bei fehlendem Livekanal aktiv. */
        }
      });
    });
    effect((onCleanup) => {
      const key = this.combinedImportConnectionIds();
      if (!key) return;
      const connections = untracked(() => this.selection.connections());
      const selectedId = untracked(() => this.selection.selectedConnection()?.connectionId);
      for (const connection of connections) {
        if (connection.connectionId === selectedId) continue;
        try {
          const remove = this.api.listenAccountImports(
            this.selection.scope(connection),
            (lastSyncedAt) => {
              if (this.combinedImportConnectionIds() !== key) return;
              this.selection.accountList.update((accounts) =>
                accounts.map((account) =>
                  account.workspaceId === connection.workspaceId &&
                  account.connectionId === connection.connectionId &&
                  account.externalAccountId === connection.externalAccountId &&
                  (!account.lastSyncedAt ||
                    Date.parse(lastSyncedAt) > Date.parse(account.lastSyncedAt))
                    ? { ...account, lastSyncedAt }
                    : account,
                ),
              );
            },
            () => void checkLatestImport(),
            () => {
              if (this.combinedImportConnectionIds() === key) this.inbox.refresh();
            },
            () => {
              if (this.combinedImportConnectionIds() === key)
                refreshConfirmedListing(this.selection.scope(connection));
            },
          );
          onCleanup(remove);
        } catch {
          // Die vorhandene Kontrollabfrage hält den gespeicherten Stand auch ohne Livekanal aktuell.
        }
      }
    });
    effect(() => {
      const token = this.auth.session()?.access_token;
      if (token && this.selection.canManage()) this.api.authenticateImports?.(token);
    });
    const importTimer = setInterval(() => {
      void checkLatestImport();
    }, 30_000);
    // Mobile Browser halten Takt und Livekanal im Hintergrund an. Beim Zurückkehren
    // sofort den Serverstand holen, statt bis zum nächsten Takt alte Daten zu zeigen.
    const checkOnReturn = () => {
      if (document.visibilityState === 'visible') void checkLatestImport(true);
    };
    document.addEventListener('visibilitychange', checkOnReturn);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(importTimer);
      document.removeEventListener('visibilitychange', checkOnReturn);
      this.disconnectImports?.();
      this.disconnectImports = null;
    });
  }

  observeCombinedImports(): () => void {
    this.combinedImportObservers.update((value) => value + 1);
    return () => this.combinedImportObservers.update((value) => value - 1);
  }
}
