import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { LucidePlus } from '@lucide/angular';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import { readContext } from '../../../../../core/services/pending-read';
import { PageHeaderComponent } from '../../../../../shared/components/page-header/page-header.component';
import { MarketplacePlatformIdentityComponent } from '../../../../../shared/components/marketplace-platform-identity/marketplace-platform-identity.component';
import { ModalShellComponent } from '../../../../../shared/components/modal-shell/modal-shell.component';
import type { MarketplaceOverviewAccount } from '../../../overview/models/marketplace-overview.models';
import { ButtonComponent } from '../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../shared/components/card/card.component';
import { KleinanzeigenAccountsComponent } from '../kleinanzeigen-accounts/kleinanzeigen-accounts.component';
import { KleinanzeigenAccountListingsComponent } from '../kleinanzeigen-account-listings/kleinanzeigen-account-listings.component';
import { MarketplaceOverviewStore } from '../../../overview/services/marketplace-overview.store';
import { KleinanzeigenActionStore } from '../../services/kleinanzeigen-action.store';
import { overviewAccountKey } from '../../../overview/models/marketplace-overview-normalization';
@Component({
  selector: 'app-kleinanzeigen-workspace',
  imports: [
    NgTemplateOutlet,
    PageHeaderComponent,
    MarketplacePlatformIdentityComponent,
    ModalShellComponent,
    ButtonComponent,
    CardComponent,
    KleinanzeigenAccountsComponent,
    KleinanzeigenAccountListingsComponent,
  ],
  providers: [MarketplaceOverviewStore],
  templateUrl: './kleinanzeigen-workspace.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class KleinanzeigenWorkspaceComponent {
  readonly page =
    (inject(ActivatedRoute).snapshot.data['page'] as string | undefined) ?? 'listings';
  readonly pageTitle =
    this.page === 'connection' ? 'Kleinanzeigen · Kontoverbindung' : 'Kleinanzeigen · Inserate';
  readonly kleinanzeigenAccount = viewChild(KleinanzeigenAccountsComponent);
  readonly workspace = inject(WorkspaceService);
  private readonly auth = inject(AuthService);
  private readonly actions = inject(KleinanzeigenActionStore);
  private refreshContext: string | null = null;
  readonly store = inject(MarketplaceOverviewStore);
  readonly addIcon = LucidePlus;
  readonly adding = signal(false);
  readonly managing = signal<MarketplaceOverviewAccount | null>(null);
  readonly accountKey = overviewAccountKey;
  readonly accounts = computed(() => this.store.platforms().flatMap((group) => group.accounts));
  constructor() {
    effect(() => {
      readContext(this.workspace);
      const userId = this.auth.currentUser()?.id;
      const workspace = this.workspace.currentWorkspace();
      this.adding.set(false);
      this.managing.set(null);
      if (userId && workspace && !workspace.archived_at)
        untracked(() => void this.reloadListings());
    });
    if (this.page === 'listings')
      effect(() => {
        for (const account of this.accounts())
          if (!this.store.section(account)?.expanded)
            untracked(() => void this.store.expand(account));
      });
    // Die Erweiterung aktualisiert den Anbieterbestand; hier werden nur gespeicherte Stände gelesen.
    const refresh = () => {
      if (
        document.visibilityState !== 'hidden' &&
        !this.adding() &&
        !this.managing() &&
        !this.actions.runningCount() &&
        !Object.values(this.store.sections()).some(
          (section) => section.selection.length || section.loading,
        )
      )
        void this.reloadListings();
    };
    const timer = setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
    });
  }
  async reloadListings(): Promise<void> {
    const workspace = this.workspace.currentWorkspace();
    const userId = this.auth.currentUser()?.id;
    if (!workspace || workspace.archived_at || !userId) return;
    const access = readContext(this.workspace);
    const context = JSON.stringify([userId, workspace.id, access]);
    if (this.refreshContext === context) return;
    this.refreshContext = context;
    try {
      if (this.store.platforms().length) await this.store.refreshPlatform('kleinanzeigen');
      else await this.store.load(workspace.id, ['kleinanzeigen']);
      if (
        this.workspace.currentWorkspace()?.id !== workspace.id ||
        access !== readContext(this.workspace) ||
        this.auth.currentUser()?.id !== userId
      )
        return;
      const managed = this.managing();
      if (
        managed &&
        !this.store
          .platforms()
          .some((group) =>
            group.accounts.some((account) => account.connectionId === managed.connectionId),
          )
      )
        this.managing.set(null);
    } finally {
      if (this.refreshContext === context) this.refreshContext = null;
    }
  }
}
