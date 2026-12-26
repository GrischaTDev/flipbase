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
import { AuthPageLayoutComponent } from '../components/auth-page-layout/auth-page-layout.component';
import { AiConnectionService } from '../../settings/services/ai-connection.service';

@Component({
  selector: 'app-ai-connection-consent',
  imports: [ReactiveFormsModule, AuthPageLayoutComponent, ButtonComponent, AiAccessEditorComponent],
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
  readonly error = signal('');
  readonly role = computed(() => this.workspace.currentRole());
  readonly access = new AiAccessSelection();
  readonly form = this.access.form;
  readonly workspaceId = computed(() => this.workspace.currentWorkspace()?.id);
  readonly canEdit = computed(() => {
    const role = this.workspace.currentRole();
    return role !== null && role !== 'accountant';
  });

  constructor() {
    effect(() => {
      this.workspaceId();
      const role = this.workspace.currentRole();
      this.access.reset(null, role);
    });
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      if (!this.authorizationId)
        throw new Error(
          'Die Anmeldeanfrage fehlt. Starte die Verbindung in deinem KI-Client erneut.',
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

  async decide(approve: boolean): Promise<void> {
    const workspaceId = this.workspaceId();
    if (this.busy() || (approve && (!workspaceId || !this.role()))) return;
    this.busy.set(true);
    this.error.set('');
    try {
      if (approve && workspaceId)
        await this.connections.approve(
          this.authorizationId,
          workspaceId,
          this.canEdit() ? this.access.accessMode : 'read',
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
