import { inject, Injectable } from '@angular/core';
import { VintedListingStorageError, type VintedListingDraft } from '../models/vinted-listing-draft';
import type { VintedListingJob } from '../models/vinted-listing-job';
import { MarketplaceAccountStore } from './marketplace-account.store';
import { VintedListingDraftService } from './vinted-listing-draft.service';

/** Beendet eine ungeklärte Veröffentlichung erst nach einem vollständigen Abgleich des Kleiderschranks. */
@Injectable({ providedIn: 'root' })
export class VintedUncertainPublicationService {
  private readonly drafts = inject(VintedListingDraftService);
  private readonly accounts = inject(MarketplaceAccountStore);

  /** Liefert false, wenn sich die Ansicht währenddessen geändert hat und nichts mehr zu melden ist. */
  async release(
    draft: Pick<VintedListingDraft, 'id' | 'workspaceId' | 'connectionId' | 'revision'>,
    job: VintedListingJob,
    stillCurrent: () => boolean,
    onSync?: () => void,
  ): Promise<boolean> {
    try {
      await this.drafts.releaseUncertain(draft, job);
    } catch (error) {
      if (
        !(error instanceof VintedListingStorageError) ||
        error.code !== 'sync_required' ||
        !job.connectionId
      )
        throw error;
      if (!stillCurrent()) return false;
      onSync?.();
      if (!this.accounts.connections().length) await this.accounts.reloadConnections();
      const synced = await this.accounts.syncConnection(job.connectionId);
      if (!stillCurrent()) return false;
      if (!synced)
        throw new Error(
          this.accounts.mutationError() ??
            'Der Vinted-Abgleich ist nicht abgeschlossen. Der Auftrag bleibt gesperrt.',
          { cause: error },
        );
      await this.drafts.releaseUncertain(draft, job);
    }
    return stillCurrent();
  }

  errorMessage(error: unknown): string {
    if (error instanceof VintedListingStorageError && error.code === 'sync_required')
      return 'Vinted hat den Kleiderschrank nur teilweise oder nicht rechtzeitig abgeglichen. Der Auftrag bleibt gesperrt.';
    return error instanceof Error ? error.message : 'Der Auftrag konnte nicht freigegeben werden.';
  }
}
