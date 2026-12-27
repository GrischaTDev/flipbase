import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VintedListingStorageError } from '../models/vinted-listing-draft';
import type { VintedListingJob } from '../models/vinted-listing-job';
import { MarketplaceAccountStore } from '../../accounts/services/marketplace-account.store';
import { VintedListingDraftService } from './vinted-listing-draft.service';
import { VintedUncertainPublicationService } from './vinted-uncertain-publication.service';

const draft = { id: '1', workspaceId: 'workspace', connectionId: 'account', revision: 1 };
const job = { id: '2', connectionId: 'account' } as VintedListingJob;

function setup() {
  const releaseUncertain = vi.fn().mockResolvedValue(undefined);
  const syncConnection = vi.fn().mockResolvedValue(true);
  TestBed.configureTestingModule({
    providers: [
      VintedUncertainPublicationService,
      { provide: VintedListingDraftService, useValue: { releaseUncertain } },
      {
        provide: MarketplaceAccountStore,
        useValue: { syncConnection, mutationError: () => null, connections: () => [job] },
      },
    ],
  });
  return {
    service: TestBed.inject(VintedUncertainPublicationService),
    releaseUncertain,
    syncConnection,
  };
}

describe('VintedUncertainPublicationService', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('gibt ohne Abgleich frei, wenn der Kleiderschrank aktuell ist', async () => {
    const { service, syncConnection } = setup();
    expect(await service.release(draft, job, () => true)).toBe(true);
    expect(syncConnection).not.toHaveBeenCalled();
  });

  it('gleicht einen veralteten Kleiderschrank genau einmal ab', async () => {
    const { service, releaseUncertain, syncConnection } = setup();
    const onSync = vi.fn();
    releaseUncertain.mockRejectedValueOnce(new VintedListingStorageError('sync_required'));
    expect(await service.release(draft, job, () => true, onSync)).toBe(true);
    expect(onSync).toHaveBeenCalledOnce();
    expect(syncConnection).toHaveBeenCalledExactlyOnceWith('account');
    expect(releaseUncertain).toHaveBeenCalledTimes(2);
  });

  it('gibt nach einem gescheiterten Abgleich nichts frei', async () => {
    const { service, releaseUncertain, syncConnection } = setup();
    releaseUncertain.mockRejectedValueOnce(new VintedListingStorageError('sync_required'));
    syncConnection.mockResolvedValueOnce(false);
    await expect(service.release(draft, job, () => true)).rejects.toThrow('bleibt gesperrt');
    expect(releaseUncertain).toHaveBeenCalledOnce();
  });

  it('beendet nichts mehr, wenn die Ansicht während des Abgleichs wechselt', async () => {
    const { service, releaseUncertain, syncConnection } = setup();
    let current = true;
    releaseUncertain.mockRejectedValueOnce(new VintedListingStorageError('sync_required'));
    syncConnection.mockImplementationOnce(async () => {
      current = false;
      return true;
    });
    expect(await service.release(draft, job, () => current)).toBe(false);
    expect(releaseUncertain).toHaveBeenCalledOnce();
  });
});
