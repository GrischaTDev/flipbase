import { ReactiveFormsModule } from '@angular/forms';
import { DatePipe, JsonPipe, DecimalPipe } from '@angular/common';
import { LucideSave } from '@lucide/angular';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import {
  AiAccessEditorComponent,
  AiAccessSelection,
  actionLabels,
} from '../../components/ai-access-editor/ai-access-editor';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import {
  AiConnectionService,
  type AiConnection,
  type AiApproval,
  type AiConnectionAccount,
} from '../../services/ai-connection.service';

@Component({
  selector: 'app-ai-connections',
  imports: [
    ReactiveFormsModule,
    ButtonComponent,
    CardComponent,

    CustomSelectComponent,
    DatePipe,
    JsonPipe,
    DecimalPipe,
    AiAccessEditorComponent,
    ModalShellComponent,
  ],
  templateUrl: './ai-connections.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class AiConnectionsComponent {
  readonly clients = [
    { value: 'claude', label: 'Claude' },
    { value: 'chatgpt', label: 'ChatGPT' },
    { value: 'other', label: 'Andere KI-App' },
  ] as const;
  readonly client = signal('claude');
  readonly reviewing = signal<{
    connection: AiConnection;
    request: AiApproval;
    workspaceId: string;
  } | null>(null);
  readonly deciding = signal(false);
  readonly decisionError = signal('');
  price(value: unknown) {
    return typeof value === 'number' || typeof value === 'string' ? Number(value) / 100 : null;
  }
  connectionStatus(connection: AiConnection) {
    if (connection.revoked_at) return 'Getrennt';
    if (!connection.connected)
      return connection.was_connected
        ? 'Erneut in der KI-App anmelden'
        : 'Warte auf den ersten Zugriff';
    return connection.last_used_at &&
      Date.now() - Date.parse(connection.last_used_at) > 15 * 60 * 1000
      ? 'Zuletzt verbunden'
      : 'Verbunden';
  }
  approvalTitle(request: AiApproval) {
    const key =
      request.action === 'enqueue_vinted_listing'
        ? request.relist
          ? 'relist'
          : String(request.input['action'])
        : request.action;
    return actionLabels[key] ?? request.action;
  }
  approvalFacts(request: AiApproval): string[] {
    const data = request.input;
    const facts: string[] = [];
    const money = (value: unknown) =>
      new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(Number(value));
    const expense = data['expense'];
    if (expense && typeof expense === 'object' && 'title' in expense && 'gross_amount' in expense)
      facts.push(String(expense.title) + ' · ' + money(expense.gross_amount));
    if (Array.isArray(data['lines']))
      for (const line of data['lines']) {
        if (!line || typeof line !== 'object') continue;
        if ('unit_sale_price' in line)
          facts.push(
            String(line.quantity) +
              ' × ' +
              String(line.title_snapshot ?? 'Artikel') +
              ' · ' +
              money(line.unit_sale_price),
          );
        else if ('received_quantity' in line)
          facts.push('Wareneingang · ' + String(line.received_quantity) + ' Stück');
      }
    if (data['expected_amount'] !== undefined)
      facts.push('Bankbetrag · ' + money(data['expected_amount']));
    if (data['scheduled_at']) facts.push('Geplant · ' + String(data['scheduled_at']));
    if (data['purchase_id']) facts.push('Einkauf · ' + String(data['purchase_id']));
    if (data['sale_id']) facts.push('Verkauf · ' + String(data['sale_id']));
    if (data['store_order_id']) facts.push('Shopauftrag · ' + String(data['store_order_id']));
    if (request.action === 'set_vinted_price') facts.push('Inserat · ' + String(data['entry_id']));
    if (request.relist) facts.push('Das bisherige Inserat kann dabei entfernt werden.');
    return facts;
  }
  review(connection: AiConnection, request: AiApproval) {
    const workspaceId = this.workspace.currentWorkspace()?.id;
    if (!workspaceId || this.deciding()) return;
    this.decisionError.set('');
    this.reviewing.set({ connection, request, workspaceId });
  }
  async decide(approve: boolean) {
    const review = this.reviewing();
    if (!review || this.deciding() || this.workspace.currentWorkspace()?.id !== review.workspaceId)
      return;
    this.deciding.set(true);
    try {
      await this.connections.decide(
        review.connection.id,
        review.workspaceId,
        review.request.id,
        approve,
      );
      if (this.reviewing() === review) {
        this.reviewing.set(null);
        await this.load(review.workspaceId);
      }
    } catch {
      this.decisionError.set('Anfrage nicht mehr verfügbar. Aktualisiere die Verbindungen.');
    } finally {
      this.deciding.set(false);
    }
  }
  readonly saveIcon = LucideSave;
  readonly connections = inject(AiConnectionService);
  readonly workspace = inject(WorkspaceService);
  readonly canEdit = computed(() => {
    const role = this.workspace.currentRole();
    return role !== null && role !== 'accountant';
  });
  readonly items = signal<readonly AiConnection[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly copied = signal(false);
  readonly editing = signal<AiConnection | null>(null);
  readonly accounts = signal<readonly AiConnectionAccount[]>([]);
  readonly role = computed(() => this.workspace.currentRole());
  readonly access = new AiAccessSelection();
  readonly selectedAccounts = this.access.selectedAccounts;
  readonly form = this.access.form;
  readonly loadingAccounts = signal(false);
  readonly saving = signal(false);
  readonly editError = signal('');
  private lastWorkspace?: string;
  private loadVersion = 0;
  private editVersion = 0;
  private editingWorkspaceId = '';

  constructor() {
    effect(() => {
      const id = this.workspace.currentWorkspace()?.id;
      ++this.editVersion;
      this.editing.set(null);
      this.reviewing.set(null);
      this.access.reset();
      this.accounts.set([]);
      void this.load(id);
    });
  }

  async load(workspaceId = this.workspace.currentWorkspace()?.id): Promise<void> {
    const version = ++this.loadVersion;
    if (this.lastWorkspace !== workspaceId) this.items.set([]);
    this.lastWorkspace = workspaceId;
    this.copied.set(false);
    this.error.set('');
    if (!workspaceId) {
      this.busy.set(false);
      return;
    }
    this.busy.set(true);
    try {
      const items = await this.connections.list(workspaceId);
      if (version === this.loadVersion) this.items.set(items);
    } catch {
      if (version === this.loadVersion)
        this.error.set('Deine KI-Verbindungen konnten nicht geladen werden.');
    } finally {
      if (version === this.loadVersion) this.busy.set(false);
    }
  }

  async copy(): Promise<void> {
    this.copied.set(false);
    this.error.set('');
    try {
      await navigator.clipboard.writeText(this.connections.endpoint);
      this.copied.set(true);
    } catch {
      this.error.set('Die Serveradresse konnte nicht kopiert werden.');
    }
  }

  async edit(connection: AiConnection): Promise<void> {
    const workspaceId = this.workspace.currentWorkspace()?.id;
    if (!this.canEdit() || !workspaceId || connection.revoked_at || this.busy() || this.saving())
      return;
    const version = ++this.editVersion;
    this.editingWorkspaceId = workspaceId;
    this.editing.set(connection);
    this.access.reset(connection);
    this.accounts.set([]);
    this.editError.set('');
    this.loadingAccounts.set(true);
    try {
      const accounts =
        this.role() === 'owner' || this.role() === 'admin'
          ? await this.connections.accounts(workspaceId)
          : [];
      if (version === this.editVersion) this.accounts.set(accounts);
    } catch {
      if (version === this.editVersion)
        this.editError.set(
          'Vinted-Konten konnten nicht geladen werden. Öffne die Bearbeitung erneut.',
        );
    } finally {
      if (version === this.editVersion) this.loadingAccounts.set(false);
    }
  }

  closeEditor(): void {
    if (this.saving()) return;
    ++this.editVersion;
    this.editing.set(null);
  }

  selectAccount(id: string, selected: boolean) {
    this.access.selectAccount(id, selected);
  }

  get canSave(): boolean {
    const connection = this.editing();
    if (
      !connection ||
      !this.canEdit() ||
      this.saving() ||
      this.loadingAccounts() ||
      this.editError() ||
      this.workspace.currentWorkspace()?.id !== this.editingWorkspaceId
    )
      return false;
    return this.access.changed;
  }

  async save(): Promise<void> {
    const connection = this.editing();
    if (!connection || !this.canSave) return;
    const workspaceId = this.editingWorkspaceId;
    const version = this.editVersion;
    this.saving.set(true);
    try {
      await this.connections.update(
        connection,
        workspaceId,
        this.access.accessMode,
        this.selectedAccounts(),
        this.access.policy(),
      );
      if (version === this.editVersion) {
        this.editing.set(null);
        await this.load(workspaceId);
      }
    } catch (cause) {
      if (version === this.editVersion) {
        const message =
          typeof cause === 'object' && cause !== null && 'message' in cause ? cause.message : null;
        this.editError.set(
          typeof message === 'string'
            ? message
            : 'Die KI-Freigabe konnte nicht gespeichert werden.',
        );
      }
    } finally {
      this.saving.set(false);
    }
  }

  async revoke(connection: AiConnection): Promise<void> {
    const workspaceId = this.workspace.currentWorkspace()?.id;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.connections.revoke(connection);
      if (this.workspace.currentWorkspace()?.id === workspaceId) await this.load(workspaceId);
    } catch {
      this.error.set(
        'Die Verbindung konnte nicht vollständig getrennt werden. Bitte erneut versuchen.',
      );
      this.busy.set(false);
    }
  }
}
