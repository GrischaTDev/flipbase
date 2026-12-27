import '@angular/compiler';
import { computed, signal } from '@angular/core';
import { FormControl, FormGroup } from '@angular/forms';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { InventoryItem, ItemMedia } from '../../../../core/models/flipbase.models';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import {
  SyncFailureAction,
  SyncStatusService,
} from '../../../../core/services/sync-status.service';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { ItemDetailComponent } from './item-detail.component';

describe('ItemDetailComponent', () => {
  describe('Aktionsmeldungen', () => {
    const item: InventoryItem = {
      id: '22222222-2222-4222-8222-222222222222',
      workspace_id: '11111111-1111-4111-8111-111111111111',
      purchase_id: null,
      title: 'Testartikel',
      condition: 'used',
      status: 'received',
      sale_state: 'no_active_sale',
      is_public_store: false,
      allocated_purchase_cost: 10,
      created_at: '2026-08-24T10:00:00.000Z',
    };

    const medium: ItemMedia = {
      id: '33333333-3333-4333-8333-333333333333',
      inventory_item_id: item.id,
      storage_path: 'artikel/bild.jpg',
      is_primary: false,
      file_name: 'bild.jpg',
      file_size: 4,
      mime_type: 'image/jpeg',
      created_at: '2026-08-24T10:01:00.000Z',
    };

    function createComponent(error: Error | null = null) {
      const toast = new ToastService();
      const syncStatus = new SyncStatusService();
      const navigate = vi.fn(async () => true);
      const routeId = signal(item.id);
      const inventoryService = {
        selectedItem: signal<InventoryItem | null>({ ...item }),
        updateItemStatus: vi.fn(async () => ({ error })),
        addItemCost: vi.fn(async () => ({ error })),
        deleteItemCost: vi.fn(async () => ({ error })),
        updateItem: vi.fn(async () => ({ error })),
        deleteItem: vi.fn(async () => ({ error })),
        resolveLegacySoldItem: vi.fn(async () => ({ error })),
      };
      const dialog = { ask: vi.fn(async () => true) };
      const mediaService = {
        loadItemMedia: vi.fn(async (_itemId: string): Promise<ItemMedia[]> => []),
        uploadItemMedia: vi.fn(
          async (
            _itemId: string,
            _file: File,
            _isPrimary: boolean,
          ): Promise<{ data: ItemMedia | null; error: Error | null }> => ({ data: medium, error }),
        ),
        setPrimary: vi.fn(async () => ({ error })),
        deleteMedia: vi.fn(async () => ({ error })),
      };
      const currentItem = computed<InventoryItem | null>(() => {
        const selectedItem = inventoryService.selectedItem();
        return selectedItem?.id === routeId() ? selectedItem : null;
      });
      const component = Object.create(ItemDetailComponent.prototype) as ItemDetailComponent;
      Object.assign(component, {
        id: routeId,
        currentItem,
        inventoryService,
        mediaService,
        preparedReads: new PreparedReadService(),
        mediaList: signal<ItemMedia[]>([]),
        isUploading: signal(false),
        uploadError: signal<string | null>(null),
        isAddingCost: signal(true),
        isEditModalOpen: signal(false),
        isLabelModalOpen: signal(false),
        previewModalUrl: signal<string | null>(null),
        costForm: new FormGroup({
          type: new FormControl<'repair'>('repair', { nonNullable: true }),
          amount: new FormControl(4, { nonNullable: true }),
          description: new FormControl('Reparatur', { nonNullable: true }),
        }),
        dialog,
        router: { navigate },
        syncStatus,
        toast,
      });
      return {
        component,
        inventoryService,
        mediaService,
        dialog,
        syncStatus,
        toast,
        navigate,
        routeId,
      };
    }

    function delayedResponse<T>() {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((promiseResolve) => {
        resolve = promiseResolve;
      });
      return { promise, resolve };
    }

    function fileEvent(files: File[]): Event {
      return {
        target: { files: files, value: 'auswahl' },
      } as unknown as Event;
    }

    describe('ItemDetailComponent – Aktionsmeldungen', () => {
      it('verwirft verspätet geladene Medien einer vorherigen Artikelroute', async () => {
        const { component, inventoryService, mediaService, routeId } = createComponent();
        const secondItem = {
          ...item,
          id: '44444444-4444-4444-8444-444444444444',
          title: 'Zweiter Artikel',
        };
        const secondMedia = {
          ...medium,
          id: '55555555-5555-4555-8555-555555555555',
          inventory_item_id: secondItem.id,
        };
        const firstResponse = delayedResponse<ItemMedia[]>();
        const secondResponse = delayedResponse<ItemMedia[]>();
        mediaService.loadItemMedia.mockImplementation((itemId: string) =>
          itemId === item.id ? firstResponse.promise : secondResponse.promise,
        );

        const firstLoad = component.loadMedia(item.id);
        routeId.set(secondItem.id);
        inventoryService.selectedItem.set(secondItem);
        const secondLoad = component.loadMedia(secondItem.id);

        secondResponse.resolve([secondMedia]);
        await secondLoad;
        firstResponse.resolve([medium]);
        await firstLoad;

        expect(component.mediaList()).toEqual([secondMedia]);
      });

      it('übernimmt keine Medien, die nicht zum geladenen Artikel gehören', async () => {
        const { component, mediaService } = createComponent();
        const foreignMedia = {
          ...medium,
          inventory_item_id: '44444444-4444-4444-8444-444444444444',
        };
        mediaService.loadItemMedia.mockResolvedValue([medium, foreignMedia]);

        await component.loadMedia(item.id);

        expect(component.mediaList()).toEqual([medium]);
      });

      it('schließt artikelbezogene Dialoge und verwirft Formulare beim Route-Wechsel', () => {
        const { component } = createComponent();
        const routeState = component as unknown as { resetRouteLocalState(): void };
        component.isEditModalOpen.set(true);
        component.isLabelModalOpen.set(true);
        component.isAddingCost.set(true);
        component.previewModalUrl.set('data:image/jpeg;base64,bild');
        component.uploadError.set('Alter Fehler');
        component.mediaList.set([medium]);
        component.costForm.setValue({
          type: 'repair',
          amount: 99,
          description: 'Eingabe für den alten Artikel',
        });

        routeState.resetRouteLocalState();

        expect(component.isEditModalOpen()).toBe(false);
        expect(component.isLabelModalOpen()).toBe(false);
        expect(component.isAddingCost()).toBe(false);
        expect(component.previewModalUrl()).toBeNull();
        expect(component.uploadError()).toBeNull();
        expect(component.mediaList()).toEqual([]);
        expect(component.costForm.getRawValue()).toEqual({
          type: 'repair',
          amount: 0,
          description: '',
        });
      });

      it('zeigt verkaufte und ungeklärte Zustände schreibgeschützt statt als Statusauswahl', () => {
        const template = readFileSync(
          'src/app/features/inventory/pages/item-detail/item-detail.component.html',
          'utf8',
        );

        expect(template).toContain('data-item-status-badge');
        expect(template).toContain("item.sale_state === 'legacy_sold_unverified'");
        expect(template).toContain("item.sale_state === 'legacy_sale_header_without_line'");
        expect(template).toContain('Korrektur erforderlich');
        expect(template).toContain('Verkaufsstatus klären');
        expect(template).toContain('Artikel ist noch vorhanden');
        expect(template).toContain('Verkauf nachtragen');
        expect(template).not.toContain('Altdaten prüfen');
        expect(template).not.toContain('Prüfgrund');
        expect(template).not.toMatch(/<input[^>]+legacy-reason/);
      });

      it('nimmt einen ungeklärten Artikel nur nach Bestätigung wieder in den Bestand auf', async () => {
        const { component, inventoryService, dialog, toast } = createComponent();
        inventoryService.selectedItem.set({
          ...item,
          status: 'sold',
          sale_state: 'legacy_sold_unverified',
        });
        dialog.ask.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

        await component.onRestoreLegacySoldItem();

        expect(inventoryService.resolveLegacySoldItem).not.toHaveBeenCalled();

        await component.onRestoreLegacySoldItem();

        expect(dialog.ask).toHaveBeenCalledTimes(2);
        expect(dialog.ask).toHaveBeenCalledWith(
          expect.objectContaining({
            title: 'Artikel wieder in Bestand nehmen?',
            confirmLabel: 'Artikel ist noch vorhanden',
          }),
        );
        expect(inventoryService.resolveLegacySoldItem).toHaveBeenCalledWith(item.id);
        expect(toast.toasts()[0]).toMatchObject({
          type: 'success',
          title: 'Artikel wurde wieder in den Bestand aufgenommen.',
        });
      });

      it('trägt einen ungeklärten Verkauf mit explizitem Legacy-Route-State nach', () => {
        const { component, inventoryService, navigate } = createComponent();
        inventoryService.selectedItem.set({
          ...item,
          status: 'sold',
          sale_state: 'legacy_sold_unverified',
        });
        const legacyActions = component as unknown as { openLegacySaleReconciliation(): void };

        legacyActions.openLegacySaleReconciliation();

        expect(navigate).toHaveBeenCalledWith(['/sales/new'], {
          state: {
            legacyReconciliation: {
              kind: 'legacy_sold_unverified',
              inventoryItemId: item.id,
            },
            saleTarget: {
              kind: 'inventory_item',
              inventoryItemId: item.id,
              title: item.title,
            },
            returnUrl: `/inventory/${item.id}`,
          },
        });
      });

      it('führt für einen veralteten Artikel weder Bestandsrücknahme noch Verkaufsnachtrag aus', async () => {
        const { component, inventoryService, dialog, navigate, routeId } = createComponent();
        const staleItem = {
          ...item,
          id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          title: 'Alter Artikel',
          status: 'sold' as const,
          sale_state: 'legacy_sold_unverified' as const,
        };
        routeId.set('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
        inventoryService.selectedItem.set(staleItem);

        await component.onRestoreLegacySoldItem();
        component.openLegacySaleReconciliation();

        expect(dialog.ask).not.toHaveBeenCalled();
        expect(inventoryService.resolveLegacySoldItem).not.toHaveBeenCalled();
        expect(navigate).not.toHaveBeenCalled();
      });

      it('prüft nach einer Bestätigung erneut Route, Artikel-ID und Verkaufsstatus', async () => {
        const { component, inventoryService, dialog, routeId } = createComponent();
        inventoryService.selectedItem.set({
          ...item,
          status: 'sold',
          sale_state: 'legacy_sold_unverified',
        });
        let confirm: (value: boolean) => void = () => undefined;
        dialog.ask.mockImplementationOnce(
          () =>
            new Promise<boolean>((resolve) => {
              confirm = resolve;
            }),
        );

        const rollback = component.onRestoreLegacySoldItem();

        expect(dialog.ask).toHaveBeenCalledOnce();
        routeId.set('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
        inventoryService.selectedItem.set({
          ...item,
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          title: 'Neuer Artikel',
          status: 'sold',
          sale_state: 'legacy_sold_unverified',
        });
        confirm(true);
        await rollback;

        expect(inventoryService.resolveLegacySoldItem).not.toHaveBeenCalled();
      });

      it.each([
        ['sold', 'sold'],
        ['legacy sold', 'legacy_sold_unverified'],
        ['header without line', 'legacy_sale_header_without_line'],
        ['status conflict', 'sale_status_conflict'],
        ['multiple sales', 'multiple_active_sales'],
      ] as const)('blockiert direkte Mutationshandler für %s', async (_label, saleState) => {
        const { component, inventoryService, dialog, navigate, toast } = createComponent();
        inventoryService.selectedItem.set({
          ...item,
          status: 'sold',
          sale_state: saleState,
        });

        await component.onChangeStatus('ready');
        await component.onTogglePublicStore(true);
        await component.onDeleteItem();

        expect(inventoryService.updateItemStatus).not.toHaveBeenCalled();
        expect(inventoryService.updateItem).not.toHaveBeenCalled();
        expect(inventoryService.deleteItem).not.toHaveBeenCalled();
        expect(dialog.ask).not.toHaveBeenCalled();
        expect(navigate).not.toHaveBeenCalled();
        expect(toast.toasts()).toEqual([]);
      });
      it('meldet einen erfolgreichen Medien-Upload', async () => {
        const { component, toast } = createComponent();

        await component.onFilesSelected(
          fileEvent([new File(['bild'], 'bild.jpg', { type: 'image/jpeg' })]),
        );

        expect(component.mediaList()).toEqual([medium]);
        expect(toast.toasts()[0]).toMatchObject({
          type: 'success',
          title: 'Bild wurde hochgeladen.',
        });
      });

      it('meldet mehrere erfolgreiche Medien-Uploads gemeinsam', async () => {
        const { component, mediaService, toast } = createComponent();
        const secondMedia = { ...medium, id: '44444444-4444-4444-8444-444444444444' };
        mediaService.uploadItemMedia
          .mockResolvedValueOnce({ data: medium, error: null })
          .mockResolvedValueOnce({ data: secondMedia, error: null });

        await component.onFilesSelected(
          fileEvent([
            new File(['eins'], 'eins.jpg', { type: 'image/jpeg' }),
            new File(['zwei'], 'zwei.jpg', { type: 'image/jpeg' }),
          ]),
        );

        expect(toast.toasts()).toHaveLength(1);
        expect(toast.toasts()[0].title).toBe('Bilder wurden hochgeladen.');
      });

      it('meldet einen Teil-Upload mit Anzahlen und macht den ersten Erfolg zum Hauptbild', async () => {
        const { component, mediaService, toast } = createComponent();
        let call = 0;
        mediaService.uploadItemMedia.mockImplementation(
          async (_itemId: string, _file: File, isPrimary: boolean) => {
            call++;
            if (call === 1) return { data: null, error: new Error('Erstes Bild fehlgeschlagen') };
            return { data: { ...medium, is_primary: isPrimary }, error: null };
          },
        );

        await component.onFilesSelected(
          fileEvent([
            new File(['eins'], 'eins.jpg', { type: 'image/jpeg' }),
            new File(['zwei'], 'zwei.jpg', { type: 'image/jpeg' }),
          ]),
        );

        expect(component.mediaList()).toEqual([{ ...medium, is_primary: true }]);
        expect(toast.toasts()).toHaveLength(1);
        expect(toast.toasts()[0]).toMatchObject({
          type: 'warning',
          title: '1 von 2 Bildern wurde hochgeladen.',
          description: '1 Bild konnte nicht hochgeladen werden.',
        });
      });

      it('erzeugt bei einem zentral gemeldeten Upload-Teilfehler keinen zweiten Warn-Toast', async () => {
        const { component, mediaService, syncStatus, toast } = createComponent();
        mediaService.uploadItemMedia
          .mockResolvedValueOnce({ data: medium, error: null })
          .mockResolvedValueOnce({
            data: null,
            error: syncStatus.report('Hochladen des Bildes', new Error('offline')),
          });

        await component.onFilesSelected(
          fileEvent([
            new File(['eins'], 'eins.jpg', { type: 'image/jpeg' }),
            new File(['zwei'], 'zwei.jpg', { type: 'image/jpeg' }),
          ]),
        );

        expect(component.mediaList()).toEqual([medium]);
        expect(syncStatus.failures()).toHaveLength(1);
        expect(toast.toasts()).toEqual([]);
      });

      it('übernimmt ein fehlgeschlagenes Bild nicht und meldet einen lokalen Fehler persistent', async () => {
        const failure = new Error('Datei konnte nicht gelesen werden.');
        const { component, toast } = createComponent(failure);

        await component.onFilesSelected(
          fileEvent([new File(['bild'], 'bild.jpg', { type: 'image/jpeg' })]),
        );

        expect(component.mediaList()).toEqual([]);
        expect(toast.toasts()[0]).toMatchObject({
          type: 'error',
          title: 'Bild konnte nicht hochgeladen werden.',
          description: failure.message,
          persistent: true,
        });
      });

      it('ändert das Hauptbild erst nach erfolgreichem Speichern', async () => {
        const { component, toast } = createComponent();
        component.mediaList.set([{ ...medium, is_primary: false }]);

        await component.onSetPrimary(medium);

        expect(component.mediaList()[0].is_primary).toBe(true);
        expect(toast.toasts()[0].title).toBe('Hauptbild wurde geändert.');
      });

      it('bearbeitet kein Medium eines anderen Artikels', async () => {
        const { component, mediaService, toast } = createComponent();
        const foreignMedia = {
          ...medium,
          inventory_item_id: '44444444-4444-4444-8444-444444444444',
        };
        component.mediaList.set([foreignMedia]);

        await component.onSetPrimary(foreignMedia);
        await component.onDeleteMedia(foreignMedia);

        expect(mediaService.setPrimary).not.toHaveBeenCalled();
        expect(mediaService.deleteMedia).not.toHaveBeenCalled();
        expect(toast.toasts()).toEqual([]);
      });

      it('ändert nach einem Route-Wechsel keinen Medienzustand der neuen Seite', async () => {
        const { component, inventoryService, mediaService, routeId, toast } = createComponent();
        const response = delayedResponse<{ error: Error | null }>();
        mediaService.setPrimary.mockReturnValue(response.promise);
        component.mediaList.set([{ ...medium, is_primary: false }]);

        const change = component.onSetPrimary(medium);
        const secondItem = {
          ...item,
          id: '44444444-4444-4444-8444-444444444444',
          title: 'Zweiter Artikel',
        };
        routeId.set(secondItem.id);
        inventoryService.selectedItem.set(secondItem);
        component.mediaList.set([]);
        response.resolve({ error: null });
        await change;

        expect(component.mediaList()).toEqual([]);
        expect(toast.toasts()).toEqual([]);
      });

      it('behält das bisherige Hauptbild bei einem Fehler bei', async () => {
        const { component, toast } = createComponent(new Error('Speichern fehlgeschlagen'));
        component.mediaList.set([{ ...medium, is_primary: false }]);

        await component.onSetPrimary(medium);

        expect(component.mediaList()[0].is_primary).toBe(false);
        expect(toast.toasts()[0]).toMatchObject({
          type: 'error',
          title: 'Hauptbild konnte nicht geändert werden.',
          persistent: true,
        });
      });

      it('entfernt ein Bild erst nach erfolgreichem Löschen', async () => {
        const { component, toast } = createComponent();
        component.mediaList.set([medium]);

        await component.onDeleteMedia(medium);

        expect(component.mediaList()).toEqual([]);
        expect(toast.toasts()[0].title).toBe('Bild wurde gelöscht.');
      });

      it('behält ein Bild bei einem Löschfehler bei', async () => {
        const { component, toast } = createComponent(new Error('Löschen fehlgeschlagen'));
        component.mediaList.set([medium]);

        await component.onDeleteMedia(medium);

        expect(component.mediaList()).toEqual([medium]);
        expect(toast.toasts()[0]).toMatchObject({
          type: 'error',
          title: 'Bild konnte nicht gelöscht werden.',
          persistent: true,
        });
      });

      it('bestätigt eine Shop-Freigabe', async () => {
        const { component, toast } = createComponent();

        await component.onTogglePublicStore(true);

        expect(toast.toasts()[0].title).toBe('Artikel wurde im Shop veröffentlicht.');
      });

      it('behält den Shop-Zustand bei einem Fehler bei', async () => {
        const { component, inventoryService, toast } = createComponent(
          new Error('Freigabe fehlgeschlagen'),
        );

        await component.onTogglePublicStore(true);

        expect(inventoryService.selectedItem()?.is_public_store).toBe(false);
        expect(toast.toasts()[0]).toMatchObject({
          type: 'error',
          title: 'Shop-Freigabe konnte nicht geändert werden.',
          persistent: true,
        });
      });

      it('bleibt bei einem Datenbankfehler auf der Artikelseite', async () => {
        const { component, toast, navigate } = createComponent(new Error('Löschen fehlgeschlagen'));

        await component.onDeleteItem();

        expect(navigate).not.toHaveBeenCalled();
        expect(toast.toasts()[0]).toMatchObject({
          type: 'error',
          title: 'Artikel konnte nicht gelöscht werden.',
          description: 'Löschen fehlgeschlagen',
        });
      });

      it('zeigt Löschen nicht für reservierte oder öffentlich angebotene Stücke an', () => {
        const { component } = createComponent();
        expect(component.canOfferDelete({ ...item, status: 'reserved' })).toBe(false);
        expect(component.canOfferDelete({ ...item, is_public_store: true })).toBe(false);
      });

      it('navigiert erst nach erfolgreichem Löschen und bestätigt die Aktion', async () => {
        const { component, toast, navigate } = createComponent();

        await component.onDeleteItem();

        expect(navigate).toHaveBeenCalledWith(['/inventory']);
        expect(toast.toasts()[0]).toMatchObject({
          type: 'success',
          title: 'Artikel wurde gelöscht.',
        });
      });

      it('erzeugt bei einem bereits zentral gemeldeten Medienfehler keinen zweiten Toast', async () => {
        const { component, mediaService, syncStatus, toast } = createComponent();
        mediaService.deleteMedia.mockImplementation(async () => ({
          error: syncStatus.report('Löschen des Bildes', new Error('offline')),
        }));
        component.mediaList.set([medium]);

        await component.onDeleteMedia(medium);

        expect(syncStatus.failures()).toHaveLength(1);
        expect(toast.toasts()).toEqual([]);
      });

      it('fasst gleiche zentral gemeldete Fehler eines Mehrfachuploads zusammen', async () => {
        const { component, mediaService, syncStatus, toast } = createComponent();
        const reportWithAction = syncStatus.report.bind(syncStatus) as (
          operation: string,
          cause: unknown,
          action?: unknown,
        ) => Error;
        mediaService.uploadItemMedia.mockImplementation(
          async (_itemId: string, _file: File, _isPrimary: boolean, action?: unknown) => ({
            data: null,
            error: reportWithAction('Hochladen des Bildes', new Error('offline'), action),
          }),
        );

        await component.onFilesSelected(
          fileEvent([
            new File(['eins'], 'eins.jpg', { type: 'image/jpeg' }),
            new File(['zwei'], 'zwei.jpg', { type: 'image/jpeg' }),
            new File(['drei'], 'drei.jpg', { type: 'image/jpeg' }),
          ]),
        );

        expect(syncStatus.failures()).toHaveLength(1);
        expect(toast.toasts()).toEqual([]);
      });

      it('zählt in einem gemischten Mehrfachupload nur lokale Fehler in der Warnung', async () => {
        const { component, mediaService, syncStatus, toast } = createComponent();
        const reportWithAction = syncStatus.report.bind(syncStatus) as (
          operation: string,
          cause: unknown,
          action?: unknown,
        ) => Error;
        mediaService.uploadItemMedia
          .mockResolvedValueOnce({ data: medium, error: null })
          .mockImplementationOnce(
            async (_itemId: string, _file: File, _isPrimary: boolean, action?: unknown) => ({
              data: null,
              error: reportWithAction('Hochladen des Bildes', new Error('offline'), action),
            }),
          )
          .mockImplementationOnce(
            async (_itemId: string, _file: File, _isPrimary: boolean, action?: unknown) => ({
              data: null,
              error: reportWithAction('Hochladen des Bildes', new Error('offline'), action),
            }),
          )
          .mockResolvedValueOnce({ data: null, error: new Error('Datei ist beschädigt') });

        await component.onFilesSelected(
          fileEvent([
            new File(['eins'], 'eins.jpg', { type: 'image/jpeg' }),
            new File(['zwei'], 'zwei.jpg', { type: 'image/jpeg' }),
            new File(['drei'], 'drei.jpg', { type: 'image/jpeg' }),
            new File(['vier'], 'vier.jpg', { type: 'image/jpeg' }),
          ]),
        );

        expect(syncStatus.failures()).toHaveLength(1);
        expect(toast.toasts()).toHaveLength(1);
        expect(toast.toasts()[0]).toMatchObject({
          type: 'warning',
          title: '1 von 4 Bildern wurde hochgeladen.',
          description: '1 Bild konnte nicht hochgeladen werden.',
          persistent: false,
        });
      });

      it('fängt einen geworfenen Upload-Fehler ab und setzt den Upload-Lifecycle zurück', async () => {
        const { component, mediaService, syncStatus, toast } = createComponent();
        let action: SyncFailureAction | undefined;
        mediaService.uploadItemMedia.mockImplementation(
          async (_itemId: string, _file: File, _isPrimary: boolean, batchAction?: unknown) => {
            action = batchAction as SyncFailureAction | undefined;
            syncStatus.report('Hochladen des Bildes', new Error('offline'), action);
            throw new Error('Upload abgebrochen');
          },
        );

        const event = fileEvent([new File(['bild'], 'bild.jpg', { type: 'image/jpeg' })]);
        await expect(component.onFilesSelected(event)).resolves.toBeUndefined();

        expect(component.isUploading()).toBe(false);
        expect(component.uploadError()).toBe('Upload abgebrochen');
        expect((event.target as HTMLInputElement).value).toBe('');
        expect(toast.toasts()[0]).toMatchObject({
          type: 'error',
          title: 'Bild konnte nicht hochgeladen werden.',
          description: 'Upload abgebrochen',
          persistent: true,
        });

        const syncId = syncStatus.failures()[0].id;
        syncStatus.dismiss(syncId);
        syncStatus.report('Hochladen des Bildes', new Error('offline'), action);

        expect(syncStatus.failures()).toHaveLength(1);
      });
    });
  });
});
