import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { ConfirmDialogService } from '../../../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { VintedUncertainPublicationService } from '../../services/vinted-uncertain-publication.service';
import { VintedListingDraftService } from '../../services/vinted-listing-draft.service';
import { VintedListingJobService } from '../../services/vinted-listing-job.service';
import { VintedListingImageService } from '../../../photos/services/vinted-listing-image.service';
import { VintedAccountViewService } from '../../../accounts/services/vinted-account-view.service';
import { emptyVintedListingContent } from '../../models/vinted-listing-content';
import {
  VintedListingStorageError,
  type VintedListingDraft,
} from '../../models/vinted-listing-draft';
import type { VintedListingJob } from '../../models/vinted-listing-job';
import { VintedListingDraftsComponent } from './vinted-listing-drafts.component';
const row: VintedListingDraft = {
  id: '1',
  workspaceId: 'workspace-a',
  content: { ...emptyVintedListingContent(), title: 'Meine Jacke' },
  connectionId: null,
  revision: 2,
  images: [],
  inventoryItemId: null,
  createdAt: '2026-10-21T12:00:00Z',
  updatedAt: '2026-10-22T12:00:00Z',
};
const olderRow: VintedListingDraft = {
  ...row,
  id: '2',
  content: { ...row.content, title: 'Älterer Entwurf' },
  createdAt: '2026-10-20T12:00:00Z',
};
async function settle() {
  TestBed.tick();
  for (let i = 0; i < 12; i++) await Promise.resolve();
  TestBed.tick();
}
function setup() {
  const workspace = signal({ id: 'workspace-a', archived_at: null });
  const account = signal<{ connectionId: string } | null>(null);
  const showAllAccounts = signal(false);
  const list = vi.fn().mockResolvedValue({ items: [row], nextCursor: null });
  const remove = vi.fn().mockResolvedValue(undefined);
  const discardUncertain = vi.fn().mockResolvedValue(undefined);
  const releaseUncertain = vi.fn().mockResolvedValue(undefined);
  const syncConnection = vi.fn().mockResolvedValue(true);
  const existingPublicationCandidate = vi.fn().mockResolvedValue(null);
  const confirmExistingPublication = vi.fn().mockResolvedValue(undefined);
  const ask = vi.fn().mockResolvedValue(true);
  /** Bereits geladene Vorschauen nach Speicherpfad. */
  const covers = signal<ReadonlyMap<string, string>>(new Map());
  const requestCoverPreviews = vi.fn();
  const coverPreviews = (drafts: readonly VintedListingDraft[]) =>
    new Map(
      drafts.flatMap(({ id, images }) => {
        const url = covers().get(images[0]?.storagePath ?? '');
        return url ? [[id, url] as const] : [];
      }),
    );
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { currentUser: signal({ id: 'user-a' }) } },
      { provide: WorkspaceService, useValue: { currentWorkspace: workspace } },
      {
        provide: MarketplaceAccountStore,
        useValue: {
          canManage: signal(true),
          connections: signal([]),
          selectedConnection: account,
          reloadConnections: vi.fn().mockResolvedValue(undefined),
          syncConnection,
          mutationError: signal(null),
        },
      },
      { provide: VintedAccountViewService, useValue: { showAllAccounts } },
      {
        provide: VintedListingDraftService,
        useValue: { list, remove, discardUncertain, releaseUncertain },
      },
      {
        provide: VintedListingJobService,
        useValue: { existingPublicationCandidate, confirmExistingPublication },
      },
      {
        provide: VintedListingImageService,
        useValue: { coverPreviews, requestCoverPreviews },
      },
      { provide: ConfirmDialogService, useValue: { ask } },
      VintedUncertainPublicationService,
    ],
  });
  const component = TestBed.runInInjectionContext(() => new VintedListingDraftsComponent());
  return {
    component,
    workspace,
    list,
    remove,
    discardUncertain,
    releaseUncertain,
    syncConnection,
    existingPublicationCandidate,
    confirmExistingPublication,
    ask,
    covers,
    requestCoverPreviews,
    account,
    showAllAccounts,
  };
}
afterEach(() => {
  vi.useRealTimers();
  TestBed.resetTestingModule();
});
const publication = (state: VintedListingJob['state']) =>
  ({
    id: '9',
    workspaceId: 'workspace-a',
    draftId: row.id,
    connectionId: 'account-a',
    draftRevision: row.revision,
    action: 'publish',
    state,
    executionMode: 'cloud',
    externalAccountId: '123',
    version: 1,
    scheduledAt: null,
    timeZone: null,
    errorCode: state === 'failed' ? 'provider_unavailable' : null,
    externalId: null,
    providerState: null,
    relistExternalId: null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }) as unknown as VintedListingJob;
describe('Vinted-Entwurfsübersicht', () => {
  it('wechselt von kontogebundenen Entwürfen zur gemeinsamen Liste', async () => {
    const { account, showAllAccounts, component, list } = setup();
    account.set({ connectionId: 'account-a' });
    const first = { ...row, connectionId: 'account-a' };
    const second = { ...olderRow, connectionId: 'account-b' };
    list.mockResolvedValueOnce({ items: [first], nextCursor: null });
    await settle();
    expect(component.drafts()).toEqual([first]);
    expect(list).toHaveBeenLastCalledWith('workspace-a', '', undefined, 'account-a');

    list.mockResolvedValueOnce({ items: [first, second], nextCursor: null });
    showAllAccounts.set(true);
    await settle();
    expect(component.drafts()).toEqual([first, second]);
    expect(list).toHaveBeenLastCalledWith('workspace-a', '', undefined, undefined);
  });
  it('zeigt eine laufende Veröffentlichung und entfernt den Entwurf erst nach der Bestätigung', async () => {
    vi.useFakeTimers();
    const { component, list } = setup();
    const publishing = { ...row, publication: publication('claimed') };
    list.mockResolvedValueOnce({ items: [publishing, olderRow], nextCursor: null });
    await settle();
    expect(component.publicationStatus(publishing)).toEqual({
      label: 'Wird vorbereitet',
      tone: 'info',
      busy: true,
    });
    list.mockResolvedValueOnce({ items: [publishing, olderRow], nextCursor: null });
    await vi.advanceTimersByTimeAsync(5000);
    await settle();
    expect(component.drafts().map((draft) => draft.id)).toEqual(['1', '2']);
    list.mockResolvedValueOnce({ items: [olderRow], nextCursor: null });
    await vi.advanceTimersByTimeAsync(5000);
    await settle();
    expect(component.drafts().map((draft) => draft.id)).toEqual(['2']);
    expect(component.announcement()).toBe('Ein Entwurf wurde veröffentlicht.');
    const calls = list.mock.calls.length;
    await vi.advanceTimersByTimeAsync(15000);
    expect(list).toHaveBeenCalledTimes(calls);
  });
  it('lässt einen fehlgeschlagenen Entwurf stehen und fragt nicht weiter nach', async () => {
    vi.useFakeTimers();
    const { component, list } = setup();
    const failed = { ...row, publication: publication('failed') };
    list.mockResolvedValueOnce({ items: [failed], nextCursor: null });
    await settle();
    expect(component.publicationStatus(failed)).toEqual({
      label: 'Vorbereitung bei Vinted fehlgeschlagen',
      tone: 'critical',
      busy: false,
    });
    await vi.advanceTimersByTimeAsync(15000);
    expect(list).toHaveBeenCalledTimes(1);
    expect(component.drafts()).toEqual([failed]);
  });
  it('loads workspace drafts without a selected account', async () => {
    const { component, list } = setup();
    await settle();
    expect(component.drafts()).toEqual([row]);
    expect(list).toHaveBeenCalledWith('workspace-a', '', undefined, undefined);
  });
  it('rejects a page arriving after changing the workspace', async () => {
    const { component, workspace, list } = setup();
    let complete!: (value: unknown) => void;
    list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    await settle();
    workspace.set({ id: 'workspace-b', archived_at: null });
    list.mockResolvedValueOnce({ items: [], nextCursor: null });
    await settle();
    complete({ items: [row], nextCursor: null });
    await settle();
    expect(component.drafts()).toEqual([]);
  });
  it('keeps server creation order when appending a page and switching views', async () => {
    const { component, list } = setup();
    const cursor = { id: row.id, createdAt: row.createdAt };
    list.mockResolvedValueOnce({ items: [row], nextCursor: cursor });
    await settle();
    list.mockResolvedValueOnce({ items: [olderRow], nextCursor: null });
    await component.loadMore();
    component.viewMode.set('list');
    expect(component.drafts()).toEqual([row, olderRow]);
    expect(list).toHaveBeenLastCalledWith('workspace-a', '', cursor, undefined);
    component.viewMode.set('grid');
    expect(component.drafts()).toEqual([row, olderRow]);
  });
  it('behält beim Aktualisieren beide Seiten und wechselt erst nach der letzten Antwort', async () => {
    const { component, list } = setup();
    const first = { items: [row], nextCursor: { id: row.id, createdAt: row.createdAt } };
    const last = { items: [olderRow], nextCursor: null };
    list.mockResolvedValueOnce(first).mockResolvedValueOnce(last);
    await settle();
    await component.loadMore();
    let finish!: (value: unknown) => void;
    list
      .mockResolvedValueOnce(first)
      .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const reloading = component.reload();
    await settle();
    expect(component.loading()).toBe(false);
    expect(component.drafts()).toEqual([row, olderRow]);
    expect(component.nextCursor()).toBeNull();
    const edited = { ...olderRow, revision: olderRow.revision + 1 };
    finish({ items: [edited], nextCursor: null });
    await reloading;
    expect(component.drafts()).toEqual([row, edited]);
  });

  it('zeigt bei gleicher Entwurfs-ID nur das Vorschaubild des aktuellen Fotos', async () => {
    const { component, list, covers, requestCoverPreviews } = setup();
    const photo = (path: string) => ({ ...row, images: [{ storagePath: path }] });
    list.mockResolvedValueOnce({ items: [photo('a')], nextCursor: null });
    await settle();
    expect(requestCoverPreviews).toHaveBeenLastCalledWith(['a'], 'card');
    expect(component.thumbnails().size).toBe(0);
    covers.set(new Map([['a', 'blob:a']]));
    expect(component.thumbnails().get(row.id)).toBe('blob:a');

    list.mockResolvedValueOnce({ items: [photo('b')], nextCursor: null });
    await component.reload();
    await settle();
    expect(requestCoverPreviews).toHaveBeenLastCalledWith(['b'], 'card');
    expect(component.thumbnails().size).toBe(0);
    covers.update((loaded) => new Map([...loaded, ['b', 'blob:b']]));
    expect(component.thumbnails().get(row.id)).toBe('blob:b');
  });

  it('zeigt nach einem Workspacewechsel keine Vorschaubilder des vorherigen', async () => {
    const { component, workspace, covers, list } = setup();
    const photo = { ...row, images: [{ storagePath: 'a' }] };
    list.mockResolvedValueOnce({ items: [photo], nextCursor: null });
    await settle();
    list.mockResolvedValueOnce({ items: [], nextCursor: null });
    workspace.set({ id: 'workspace-b', archived_at: null });
    await settle();
    covers.set(new Map([['a', 'blob:a']]));
    expect(component.drafts()).toEqual([]);
    expect(component.thumbnails().size).toBe(0);
  });
  it('ordnet einen ungeklärten Entwurf direkt auf der bestehenden Entwurfsseite zu', async () => {
    const {
      component,
      list,
      ask,
      existingPublicationCandidate,
      confirmExistingPublication,
      remove,
    } = setup();
    const job = {
      ...publication('outcome_unknown'),
      errorCode: 'provider_unconfirmed_save_response',
    };
    const pending = { ...row, connectionId: 'account-a', publication: job };
    list.mockResolvedValueOnce({ items: [pending, olderRow], nextCursor: null });
    await settle();
    expect(component.canAssign(pending)).toBe(true);
    await component.assignPublication(pending);
    expect(component.actionError()).toContain('Kein eindeutiges aktives Inserat');
    expect(confirmExistingPublication).not.toHaveBeenCalled();
    existingPublicationCandidate.mockResolvedValue({ title: 'Meine Jacke', externalId: '456' });
    ask.mockResolvedValueOnce(false);
    await component.assignPublication(pending);
    expect(confirmExistingPublication).not.toHaveBeenCalled();
    expect(component.drafts()).toContain(pending);
    await component.assignPublication(pending);
    expect(confirmExistingPublication).toHaveBeenCalledExactlyOnceWith(job, '456');
    expect(component.drafts()).toEqual([olderRow]);
    expect(component.announcement()).toBe('Veröffentlichung bestätigt.');
    expect(remove).not.toHaveBeenCalled();
  });
  it('verwirft einen ungeklärten Entwurf erst nach separater Bestätigung und nur in Flipbase', async () => {
    const { component, list, ask, discardUncertain, remove } = setup();
    const job = { ...publication('outcome_unknown'), executionMode: 'local' as const };
    const pending = { ...row, connectionId: 'account-a', publication: job };
    list.mockResolvedValueOnce({ items: [pending, olderRow], nextCursor: null });
    await settle();
    expect(component.canAssign(pending)).toBe(false);
    ask.mockResolvedValueOnce(false);
    await component.deleteDraft(pending);
    expect(discardUncertain).not.toHaveBeenCalled();
    await component.deleteDraft(pending);
    expect(ask).toHaveBeenLastCalledWith(
      expect.objectContaining({
        confirmLabel: 'Nur Flipbase-Entwurf löschen',
        text: expect.stringContaining('Vinted-Inserat bleibt bestehen'),
      }),
    );
    expect(discardUncertain).toHaveBeenCalledExactlyOnceWith(pending, job);
    expect(remove).not.toHaveBeenCalled();
    expect(component.drafts()).toEqual([olderRow]);
  });
  it('gibt einen ungeklärten Cloud-Auftrag erst nach Bestätigung frei und behält den Entwurf', async () => {
    const { component, list, ask, releaseUncertain, remove, discardUncertain } = setup();
    const job = { ...publication('outcome_unknown'), stage: 'photo_preview' };
    const pending = { ...row, connectionId: 'account-a', publication: job };
    list.mockResolvedValueOnce({ items: [pending], nextCursor: null });
    await settle();
    expect(component.publicationStatus(pending)?.label).toBe('Vinted-Fotovorschau nicht bestätigt');
    expect(component.canRelease(pending)).toBe(true);
    expect(
      component.canRelease({
        ...pending,
        publication: {
          ...job,
          externalId: '998877',
          errorCode: 'provider_unconfirmed_saved_item_check',
        },
      }),
    ).toBe(true);
    expect(
      component.canRelease({
        ...pending,
        publication: {
          ...job,
          externalId: '998877',
          errorCode: 'provider_unconfirmed_save_navigation',
        },
      }),
    ).toBe(false);
    ask.mockResolvedValueOnce(false);
    await component.releasePublication(pending);
    expect(releaseUncertain).not.toHaveBeenCalled();
    await component.releasePublication(pending);
    expect(releaseUncertain).toHaveBeenCalledExactlyOnceWith(pending, job);
    expect(component.drafts()).toEqual([{ ...pending, publication: null }]);
    expect(remove).not.toHaveBeenCalled();
    expect(discardUncertain).not.toHaveBeenCalled();
  });
  it('startet bei abweichendem Entwurfskonto weder Abgleich noch Freigabe', async () => {
    const { component, list, ask, syncConnection, releaseUncertain } = setup();
    const pending = {
      ...row,
      connectionId: 'account-b',
      publication: publication('outcome_unknown'),
    };
    list.mockResolvedValueOnce({ items: [pending], nextCursor: null });
    await settle();
    await component.releasePublication(pending);
    expect(ask).not.toHaveBeenCalled();
    expect(syncConnection).not.toHaveBeenCalled();
    expect(releaseUncertain).not.toHaveBeenCalled();
  });
  it.each(['success', 'duplicate', 'partial', 'failed', 'switched'])(
    'prüft bei der Freigabe nur das Konto des Auftrags (%s)',
    async (mode) => {
      const {
        component,
        list,
        releaseUncertain,
        syncConnection,
        account,
        showAllAccounts,
        workspace,
      } = setup();
      showAllAccounts.set(true);
      account.set({ connectionId: 'account-b' });
      const job = publication('outcome_unknown');
      const pending = { ...row, connectionId: 'account-a', publication: job };
      list.mockResolvedValueOnce({ items: [pending], nextCursor: null });
      await settle();
      const stale = new VintedListingStorageError('sync_required');
      releaseUncertain.mockRejectedValueOnce(
        mode === 'duplicate' ? new VintedListingStorageError('request_failed') : stale,
      );
      if (mode === 'partial') releaseUncertain.mockRejectedValueOnce(stale);
      if (mode === 'failed') syncConnection.mockResolvedValueOnce(false);
      if (mode === 'switched')
        syncConnection.mockImplementationOnce(async () => {
          workspace.set({ id: 'workspace-b', archived_at: null });
          return true;
        });
      await component.releasePublication(pending);
      if (mode === 'duplicate') expect(syncConnection).not.toHaveBeenCalled();
      else expect(syncConnection).toHaveBeenCalledExactlyOnceWith('account-a');
      expect(releaseUncertain).toHaveBeenCalledTimes(
        mode === 'success' || mode === 'partial' ? 2 : 1,
      );
      expect(releaseUncertain).toHaveBeenLastCalledWith(pending, job);
      if (mode !== 'switched')
        expect(component.drafts()[0]?.publication).toEqual(mode === 'success' ? null : job);
      expect(component.releasingId()).toBeNull();
    },
  );
  it('leaves a draft untouched when deletion is cancelled', async () => {
    const { component, remove, ask } = setup();
    ask.mockResolvedValueOnce(false);
    await settle();
    await component.deleteDraft(row);
    expect(remove).not.toHaveBeenCalled();
    expect(component.drafts()).toEqual([row]);
    expect(component.deletingId()).toBeNull();
  });
  it('removes only the confirmed draft and its preview', async () => {
    const { component, list, remove, covers } = setup();
    const photo = { ...row, images: [{ storagePath: 'a' }] } as unknown as VintedListingDraft;
    list.mockResolvedValueOnce({ items: [photo, olderRow], nextCursor: null });
    covers.set(new Map([['a', 'blob:a']]));
    await settle();
    expect(component.thumbnails().has(row.id)).toBe(true);
    await component.deleteDraft(photo);
    expect(remove).toHaveBeenCalledExactlyOnceWith(photo);
    expect(component.drafts()).toEqual([olderRow]);
    expect(component.thumbnails().has(row.id)).toBe(false);
    expect(component.announcement()).toBe('Entwurf gelöscht.');
  });
  it('keeps the list and exposes an action error when deletion fails', async () => {
    const { component, remove } = setup();
    remove.mockRejectedValueOnce(new Error('Der Entwurf wurde inzwischen geändert.'));
    await settle();
    await component.deleteDraft(row);
    expect(component.drafts()).toEqual([row]);
    expect(component.error()).toBeNull();
    expect(component.actionError()).toBe('Der Entwurf wurde inzwischen geändert.');
    expect(component.deletingId()).toBeNull();
    expect(component.announcement()).toBe('');
  });
  it('loads the next page after deleting the last visible draft', async () => {
    const { component, list } = setup();
    const cursor = { id: row.id, createdAt: row.createdAt };
    list.mockResolvedValueOnce({ items: [row], nextCursor: cursor });
    await settle();
    list.mockResolvedValueOnce({ items: [olderRow], nextCursor: null });
    await component.deleteDraft(row);
    expect(component.drafts()).toEqual([olderRow]);
    expect(component.nextCursor()).toBeNull();
    expect(list).toHaveBeenLastCalledWith('workspace-a', '', cursor, undefined);
  });
  it('does not delete after switching workspaces while confirming', async () => {
    const { component, workspace, list, ask, remove } = setup();
    let confirm!: (value: boolean) => void;
    ask.mockImplementationOnce(() => new Promise((resolve) => (confirm = resolve)));
    await settle();
    const deletion = component.deleteDraft(row);
    list.mockResolvedValueOnce({ items: [], nextCursor: null });
    workspace.set({ id: 'workspace-b', archived_at: null });
    await settle();
    confirm(true);
    await deletion;
    expect(remove).not.toHaveBeenCalled();
    expect(component.deletingId()).toBeNull();
  });
  it('ignores a completed deletion in a previous workspace', async () => {
    const { component, workspace, list, remove } = setup();
    let complete!: () => void;
    remove.mockImplementationOnce(() => new Promise<void>((resolve) => (complete = resolve)));
    await settle();
    const deletion = component.deleteDraft(row);
    await settle();
    const otherRow = { ...olderRow, workspaceId: 'workspace-b' };
    list.mockResolvedValueOnce({ items: [otherRow], nextCursor: null });
    workspace.set({ id: 'workspace-b', archived_at: null });
    await settle();
    complete();
    await deletion;
    expect(component.drafts()).toEqual([otherRow]);
    expect(component.announcement()).toBe('');
  });
  it('prevents duplicate deletion while a request is pending', async () => {
    const { component, remove, ask } = setup();
    let complete!: () => void;
    remove.mockImplementationOnce(() => new Promise<void>((resolve) => (complete = resolve)));
    await settle();
    const deletion = component.deleteDraft(row);
    await settle();
    await component.deleteDraft(row);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    complete();
    await deletion;
  });
  for (const searchFinishesFirst of [true, false]) {
    it(`keeps a deleted draft out of changed search results arriving ${searchFinishesFirst ? 'before' : 'after'} deletion`, async () => {
      vi.useFakeTimers();
      const { component, list, remove } = setup();
      let completeDelete!: () => void;
      let completeSearch!: (value: unknown) => void;
      remove.mockImplementationOnce(
        () => new Promise<void>((resolve) => (completeDelete = resolve)),
      );
      await settle();
      const deletion = component.deleteDraft(row);
      await settle();
      list.mockImplementationOnce(() => new Promise((resolve) => (completeSearch = resolve)));
      component.setSearch('Jacke');
      await vi.advanceTimersByTimeAsync(250);
      await settle();
      expect(list).toHaveBeenLastCalledWith('workspace-a', 'Jacke', undefined, undefined);
      if (searchFinishesFirst) {
        completeSearch({ items: [row], nextCursor: null });
        await settle();
      }
      completeDelete();
      await deletion;
      if (!searchFinishesFirst) completeSearch({ items: [row], nextCursor: null });
      await settle();
      expect(component.drafts()).toEqual([]);
      expect(component.deletingId()).toBeNull();
      expect(remove).toHaveBeenCalledExactlyOnceWith(row);
    });
  }
  it('does not reintroduce a deleted draft from an in-flight page', async () => {
    const { component, list } = setup();
    let completePage!: (value: unknown) => void;
    list.mockResolvedValueOnce({
      items: [row],
      nextCursor: { id: row.id, createdAt: row.createdAt },
    });
    await settle();
    list.mockImplementationOnce(() => new Promise((resolve) => (completePage = resolve)));
    const more = component.loadMore();
    await component.deleteDraft(row);
    completePage({ items: [row, olderRow], nextCursor: null });
    await more;
    await settle();
    expect(component.drafts()).toEqual([olderRow]);
  });
});
