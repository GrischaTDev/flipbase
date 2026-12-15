import { ReactiveFormsModule } from '@angular/forms';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import {
  AiAccessEditorComponent,
  AiAccessSelection,
} from '../../settings/components/ai-access-editor/ai-access-editor';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CardComponent } from '../../../shared/components/card/card.component';
import {
  AiConnectionService,
  type AiConnectionAccount,
} from '../../settings/services/ai-connection.service';

@Component({
  selector: 'app-ai-connection-consent',
  imports: [ReactiveFormsModule, ButtonComponent, CardComponent, AiAccessEditorComponent],
  templateUrl: './ai-connection-consent.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AiConnectionConsentComponent {
  private readonly connections = inject(AiConnectionService);
  readonly workspace = inject(WorkspaceService);
  private readonly authorizationId =
    inject(ActivatedRoute).snapshot.queryParamMap.get('authorization_id') ?? '';
  readonly clientName = signal('');
  readonly busy = signal(true);
  readonly loadingAccounts = signal(false);
  readonly error = signal('');
  readonly accounts = signal<readonly AiConnectionAccount[]>([]);
  readonly role = computed(() => this.workspace.currentRole());
  readonly access = new AiAccessSelection();
  readonly selectedAccounts = this.access.selectedAccounts;
  readonly form = this.access.form;
  readonly workspaceId = computed(() => this.workspace.currentWorkspace()?.id);
  readonly canEdit = computed(() => {
    const role = this.workspace.currentRole();
    return role !== null && role !== 'accountant';
  });
  private accountVersion = 0;

  constructor() {
    effect(() => {
      const id = this.workspaceId();
      const role = this.workspace.currentRole();
      this.access.reset();
      void this.loadAccounts(role === 'owner' || role === 'admin' ? id : undefined);
    });
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      if (!this.authorizationId)
        throw new Error(
          'Die Anmeldeanfrage fehlt. Starte die Verbindung in Deinem KI-Client erneut.',
        );
      const { data, error } = await this.connections.authorizationDetails(this.authorizationId);
      if (error) throw error;
      if ('redirect_url' in data) {
        window.location.assign(data.redirect_url);
        return;
      }
      this.clientName.set(data.client.name);
    } catch (cause) {
      this.error.set(
        cause instanceof Error
          ? cause.message
          : 'Die Anmeldung ist abgelaufen. Starte die Verbindung erneut.',
      );
    } finally {
      this.busy.set(false);
    }
  }

  private async loadAccounts(workspaceId: string | undefined): Promise<void> {
    const version = ++this.accountVersion;
    this.accounts.set([]);
    this.selectedAccounts.set([]);
    if (!workspaceId) {
      this.loadingAccounts.set(false);
      return;
    }
    this.loadingAccounts.set(true);
    try {
      const accounts = await this.connections.accounts(workspaceId);
      if (version === this.accountVersion) this.accounts.set(accounts);
    } catch {
      if (version === this.accountVersion)
        this.error.set('Vinted-Konten konnten nicht geladen werden.');
    } finally {
      if (version === this.accountVersion) this.loadingAccounts.set(false);
    }
  }

  selectAccount(id: string, selected: boolean) {
    this.access.selectAccount(id, selected);
  }

  async decide(approve: boolean): Promise<void> {
    const workspaceId = this.workspaceId();
    if (this.busy() || (approve && (!workspaceId || this.loadingAccounts()))) return;
    this.busy.set(true);
    this.error.set('');
    try {
      if (approve && workspaceId)
        await this.connections.approve(
          this.authorizationId,
          workspaceId,
          this.canEdit() ? this.access.accessMode : 'read',
          this.selectedAccounts(),
          this.access.policy(),
        );
      else await this.connections.deny(this.authorizationId);
    } catch (cause) {
      this.error.set(
        cause instanceof Error ? cause.message : 'Die Verbindung konnte nicht bestätigt werden.',
      );
      this.busy.set(false);
    }
  }
}
