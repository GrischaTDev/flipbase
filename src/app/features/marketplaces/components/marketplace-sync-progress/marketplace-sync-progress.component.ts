import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { LoadingIndicatorComponent } from '../../../../shared/components/loading-indicator/loading-indicator.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { NoticeBannerComponent } from '../../../../shared/components/notice-banner/notice-banner.component';
import {
  MARKETPLACE_SYNC_SOURCE_LABELS,
  marketplaceSyncWarningSources,
  type MarketplaceSyncSource,
} from '../../models/marketplace-sync-results';
import type { MarketplaceSyncProgress } from '../../services/marketplace-browser-test-api.service';

const steps = [
  { id: 'browser', label: 'Verbindung vorbereiten' },
  { id: 'profile', label: 'Profil abrufen' },
  { id: 'publications', label: 'Inserate laden' },
  { id: 'conversations', label: 'Nachrichten laden' },
  { id: 'sales', label: 'Verkäufe abgleichen' },
  { id: 'persist', label: 'Daten übernehmen' },
  { id: 'cleanup', label: 'Verbindung beenden' },
] as const;

const stepSources: Partial<Record<(typeof steps)[number]['id'], readonly MarketplaceSyncSource[]>> =
  {
    profile: ['profile'],
    publications: ['publications'],
    conversations: ['conversations', 'messages'],
    sales: ['sales', 'feedback'],
  };

const STAGE_LABELS: Record<string, string> = {
  browser: 'Verbindung vorbereiten',
  profile: 'Profil abrufen',
  publications: 'Inserate laden',
  conversations: 'Nachrichten laden',
  sales: 'Verkäufe abgleichen',
  persist: 'Daten übernehmen',
  cleanup: 'Verbindung beenden',
};

type StepStatus =
  'complete' | 'active' | 'failed' | 'incomplete' | 'partial' | 'pending' | 'skipped' | 'open';

const STEP_STATUS_LABELS: Record<StepStatus, string> = {
  complete: 'Abgeschlossen',
  active: 'Läuft',
  failed: 'Fehlgeschlagen',
  incomplete: 'Nicht vollständig',
  partial: 'Teilweise',
  pending: 'Ausstehend',
  skipped: 'Nicht ausgeführt',
  open: 'Noch offen',
};

const ERROR_EXPLANATIONS: Record<string, { summary: string; detail: string }> = {
  identity: {
    summary: 'Sitzung nicht mehr aktiv (HTTP 401)',
    detail: 'Vinted hat die gespeicherte Anmeldung abgewiesen. Melde dich erneut bei Vinted an.',
  },
  browser: {
    summary: 'Browser-Start fehlgeschlagen',
    detail:
      'Der Cloudbrowser konnte nicht gestartet werden. Mögliche Ursachen: Verbindungsabbruch oder GoLogin-Kapazitätsgrenze.',
  },
  profile: {
    summary: 'Profilabruf verweigert',
    detail:
      'Vinted hat beim Lesen der Benutzerdaten nicht geantwortet oder verlangt eine Sicherheitsprüfung (z. B. Captcha).',
  },
  publications: {
    summary: 'Inserate nicht geladen',
    detail: 'Der Artikelabruf wurde von Vinted abgebrochen oder durch ein Rate-Limit verlangsamt.',
  },
  conversations: {
    summary: 'Nachrichten nicht geladen',
    detail: 'Die Unterhaltungen konnten nicht vollständig von Vinted übertragen werden.',
  },
  sales: {
    summary: 'Verkäufe nicht geladen',
    detail: 'Die Transaktionsdaten konnten von Vinted nicht abgerufen werden.',
  },
  access: {
    summary: 'Berechtigung unterbrochen',
    detail:
      'Die Berechtigungsprüfung für das Marktplatzkonto wurde während des Vorgangs unterbrochen.',
  },
  interrupted: {
    summary: 'Auftrag vorzeitig unterbrochen',
    detail: 'Der Hintergrundauftrag wurde durch einen Serverneustart oder Timeout unterbrochen.',
  },
};

export interface SyncDiagnosticInfo {
  readonly operationId: string | null;
  readonly stage: string | null;
  readonly stageLabel: string | null;
  readonly errorCode: string | null;
  readonly summary: string;
  readonly detail: string | null;
  readonly hasError: boolean;
  readonly serverCommand: string;
}

@Component({
  selector: 'app-marketplace-sync-progress',
  imports: [
    NgTemplateOutlet,
    ModalShellComponent,
    ButtonComponent,
    LoadingIndicatorComponent,
    NoticeBannerComponent,
  ],
  templateUrl: './marketplace-sync-progress.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
})
export class MarketplaceSyncProgressComponent {
  readonly inline = input(false);
  readonly progress = input<MarketplaceSyncProgress | null>(null);
  readonly error = input<string | null>(null);
  readonly reconnectLink = input<string | null>(null);
  readonly closed = output<void>();
  readonly steps = steps;
  readonly warningSources = computed(() =>
    marketplaceSyncWarningSources(this.progress()?.sourceResults).map((source) => ({
      source,
      label: MARKETPLACE_SYNC_SOURCE_LABELS[source],
    })),
  );

  readonly showDiagnostics = signal(false);
  readonly copiedCommand = signal(false);

  private readonly displayStage = computed(() => {
    const progress = this.progress();
    if (progress?.state !== 'failed' || progress.stage !== 'cleanup') return progress?.stage;
    // Der Abschluss setzt auch bei früheren Lesefehlern die letzte Phase auf cleanup.
    const code = progress.errorCode;
    if (code === 'messages') return 'conversations';
    if (code === 'transaction') return 'sales';
    return steps.find((step) => step.id === code)?.id ?? progress.stage;
  });

  readonly currentIndex = computed(() => {
    const stage = this.displayStage();
    return Math.max(
      0,
      steps.findIndex((step) => step.id === stage),
    );
  });

  readonly progressPercent = computed(() => {
    const state = this.progress()?.state;
    if (state === 'succeeded') return 100;
    if (!state || state === 'queued') return 12;
    const completed = this.stepResults().filter((step) => step.status === 'complete').length;
    return Math.min(95, Math.max(18, Math.round(((completed + 0.5) / steps.length) * 100)));
  });

  readonly stepResults = computed(() => {
    const stageProgress = this.progress()?.stageProgress;
    return steps.map((step, index) => {
      const status = this.stepStatus(index);
      let statusLabel = STEP_STATUS_LABELS[status];
      if (status === 'active' && stageProgress && stageProgress.current > 0) {
        statusLabel =
          stageProgress.total !== null && stageProgress.total >= stageProgress.current
            ? `${stageProgress.current} von ${stageProgress.total}`
            : `${stageProgress.current} geladen`;
      }
      return { ...step, status, statusLabel };
    });
  });

  readonly diagnosticInfo = computed<SyncDiagnosticInfo>(() => {
    const currentProgress = this.progress();
    const hasError = this.error() !== null || currentProgress?.state === 'failed';
    const errorCode = currentProgress?.errorCode ?? null;
    const stage = this.displayStage() ?? null;
    const stageLabel = stage ? (STAGE_LABELS[stage] ?? stage) : null;
    const explanation = errorCode
      ? ERROR_EXPLANATIONS[errorCode === 'messages' ? 'conversations' : errorCode]
      : undefined;

    return {
      operationId: currentProgress?.id ?? null,
      stage,
      stageLabel,
      errorCode,
      summary: explanation?.summary ?? (hasError ? 'Unerwartete Unterbrechung' : 'Keine Fehler'),
      detail:
        explanation?.detail ??
        (hasError ? 'Die Ausführung konnte an diesem Schritt nicht fortgesetzt werden.' : null),
      hasError,
      serverCommand: 'docker logs --tail 100 flipbase-marketplace-worker',
    };
  });

  completed(index: number): boolean {
    return this.stepStatus(index) === 'complete';
  }

  private stepStatus(index: number): StepStatus {
    const progress = this.progress();
    const step = steps[index];
    if (!step) return 'pending';
    const current = index === this.currentIndex();
    if (current && progress?.state === 'failed') return 'failed';
    if (step.id === 'cleanup' && progress?.state === 'failed' && progress.stage === 'cleanup')
      return 'complete';
    if (current && (progress?.state === 'running' || progress?.state === 'queued')) return 'active';
    const terminal = progress?.state === 'succeeded' || progress?.state === 'failed';
    if (progress?.state !== 'succeeded' && index >= this.currentIndex()) {
      return terminal ? 'skipped' : 'pending';
    }
    if (step.id === 'cleanup' && progress?.errorCode === 'cleanup') return 'open';
    const results = progress?.sourceResults;
    const sources = stepSources[step.id]?.map((source) => results?.[source]);
    if (sources?.some((result) => result?.status === 'failed' || result?.failure))
      return 'incomplete';
    if (sources?.some((result) => result?.status === 'partial')) return 'partial';
    return 'complete';
  }

  toggleDiagnostics(): void {
    this.showDiagnostics.update((visible) => !visible);
  }

  async copyCommand(): Promise<void> {
    const cmd = this.diagnosticInfo().serverCommand;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(cmd);
        this.copiedCommand.set(true);
        setTimeout(() => this.copiedCommand.set(false), 2000);
      } catch {
        // Fallback wenn Clipboard-Zugriff verweigert wird
      }
    }
  }
}
