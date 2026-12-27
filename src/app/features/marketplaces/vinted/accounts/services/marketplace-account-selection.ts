import { computed, inject, signal } from '@angular/core';
import { AuthService } from '../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../core/services/workspace.service';
import type {
  AccountScope,
  MarketplaceConnection,
} from '../../../shared/models/marketplace.models';
import type {
  MarketplaceEntryKind,
  MarketplaceSnapshot,
} from '../../../shared/models/marketplace-read.models';

/** Zuletzt gewähltes Konto je Nutzer und Arbeitsbereich. */
export function savedVintedConnectionKey(context: string): string {
  return `flipbase:vinted:last-account:${context}`;
}

/** Aktive Kontoauswahl und Gültigkeit laufender Anfragen einer geöffneten Seite. */
export class MarketplaceAccountSelection {
  private readonly workspace = inject(WorkspaceService);
  private readonly auth = inject(AuthService);
  readonly contextKey = computed(() => {
    const userId = this.auth.currentUser()?.id;
    const workspace = this.workspace.currentWorkspace();
    return userId && workspace && !workspace.archived_at
      ? JSON.stringify([userId, workspace.id])
      : null;
  });
  readonly loadedContext = signal<string | null>(null);
  readonly loadedAccess = signal<object | null | undefined>(undefined);
  readonly current = computed(
    () =>
      this.contextKey() !== null &&
      this.loadedContext() === this.contextKey() &&
      this.loadedAccess() === this.workspace.readContext?.(),
  );
  readonly accountList = signal<readonly MarketplaceConnection[]>([]);
  readonly activeId = signal<string | null>(null);
  readonly hasExplicitConnectionSelection = signal(false);
  // Reaktives Signal für abhängige Ansichten bei jeder neuen Auswahl.
  readonly epoch = signal(0);
  readonly accountSnapshot = signal<MarketplaceSnapshot | null>(null);
  readonly access = signal(false);
  readonly fetchingPage = signal<MarketplaceEntryKind | null>(null);
  readonly loadError = signal<string | null>(null);
  // Verwirft verspätete Antworten auch bei erneuter Auswahl desselben Kontos.
  revision = 0;
  destroyed = false;

  readonly connections = computed(() => (this.current() ? this.accountList() : []));
  readonly accountLimit = 10;
  readonly remainingSlots = computed(() =>
    Math.max(0, this.accountLimit - this.connections().length),
  );
  readonly canManage = computed(() => this.current() && this.access());
  readonly selectedConnection = computed(
    () => this.connections().find((item) => item.connectionId === this.activeId()) ?? null,
  );
  readonly localInboxUnavailable = computed(() => {
    const connection = this.selectedConnection();
    return (
      connection?.executionMode === 'local' &&
      connection.capabilities['conversations.read'] !== 'verified'
    );
  });
  readonly localSalesUnavailable = computed(() => {
    const connection = this.selectedConnection();
    return (
      connection?.executionMode === 'local' && connection.capabilities['sales.read'] !== 'verified'
    );
  });
  readonly selectionVersion = this.epoch.asReadonly();
  readonly snapshot = computed(() =>
    this.current() && this.canManage() ? this.accountSnapshot() : null,
  );
  readonly loadingPage = computed(() => (this.current() ? this.fetchingPage() : null));
  readonly error = computed(() => (this.current() ? this.loadError() : null));
  readSavedConnection(context: string): string | null {
    try {
      return localStorage.getItem(savedVintedConnectionKey(context));
    } catch {
      return null;
    }
  }

  saveConnection(context: string, connectionId: string): void {
    try {
      // Ausschließlich die Konto-ID speichern; keine Profildaten oder Zugangsdaten.
      localStorage.setItem(savedVintedConnectionKey(context), connectionId);
    } catch {
      // Kontowechsel bleiben auch bei gesperrtem Browserspeicher möglich.
    }
  }

  scope(connection: MarketplaceConnection): AccountScope {
    return Object.freeze({
      workspaceId: connection.workspaceId,
      connectionId: connection.connectionId,
    });
  }

  isCurrent(key: string): boolean {
    return !this.destroyed && this.current() && this.contextKey() === key;
  }
}
