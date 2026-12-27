import '@angular/compiler';
import { signal } from '@angular/core';
import { FormControl, FormGroup } from '@angular/forms';
import { describe, expect, it, vi } from 'vitest';
import { InventoryItem, ItemCondition, ItemStatus } from '../../../../core/models/flipbase.models';
import {
  SyncFailureAction,
  SyncStatusService,
} from '../../../../core/services/sync-status.service';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { ItemCreateModalComponent } from './item-create-modal.component';

const item: InventoryItem = {
  id: '22222222-2222-4222-8222-222222222222',
  workspace_id: '11111111-1111-4111-8111-111111111111',
  purchase_id: null,
  title: 'Neuer Artikel',
  condition: 'used',
  status: 'received',
  allocated_purchase_cost: 10,
  created_at: '2026-08-24T10:00:00.000Z',
};

function createComponent(
  result: { data: InventoryItem | null; error: Error | null },
  existingItem: InventoryItem | null = null,
) {
  const toast = new ToastService();
  const syncStatus = new SyncStatusService();
  const created = { emit: vi.fn() };
  const closed = { emit: vi.fn() };
  const inventoryService = {
    createItem: vi.fn(async (_payload?: unknown, _action?: unknown) => result),
    updateItem: vi.fn(async () => ({ error: result.error })),
  };
  const mediaService = {
    uploadItemMedia: vi.fn(async () => ({ data: null, error: null })),
  };
  const component = Object.create(ItemCreateModalComponent.prototype) as ItemCreateModalComponent;
  Object.assign(component, {
    inventoryService,
    item: signal<InventoryItem | null>(existingItem),
    form: new FormGroup({
      purchase_id: new FormControl<string | null>(null),
      title: new FormControl('Neuer Artikel', { nonNullable: true }),
      category_id: new FormControl<string | null>(null),
      brand_id: new FormControl<string | null>(null),
      model: new FormControl(''),
      condition: new FormControl<ItemCondition>('used', { nonNullable: true }),
      status: new FormControl<ItemStatus>('received', { nonNullable: true }),
      sku: new FormControl(''),
      ean: new FormControl(''),
      description: new FormControl(''),
      condition_notes: new FormControl(''),
      allocated_purchase_cost: new FormControl(10, { nonNullable: true }),
      expected_value: new FormControl<number | null>(20),
      count: new FormControl(1, { nonNullable: true }),
    }),
    isSubmitting: signal(false),
    errorMessage: signal<string | null>(null),
    categorySuggestion: signal<string | null>(null),
    brandSuggestion: signal<string | null>(null),
    selectedImageFile: signal<File | null>(null),
    mediaService,
    logger: { warn: vi.fn() },
    created,
    closed,
    toast,
    syncStatus,
  });

  return { component, inventoryService, mediaService, toast, syncStatus, created, closed };
}

describe('ItemCreateModalComponent – Toast-Rückmeldung', () => {
  it('meldet einen fehlgeschlagenen Speichervorgang rot und hält den Dialog offen', async () => {
    const { component, toast, closed } = createComponent({
      data: null,
      error: new Error('Speichern fehlgeschlagen'),
    });

    await component.onSubmit();

    expect(closed.emit).not.toHaveBeenCalled();
    expect(toast.toasts()[0]).toMatchObject({
      type: 'error',
      title: 'Artikel konnte nicht gespeichert werden.',
      description: 'Speichern fehlgeschlagen',
      persistent: true,
    });
  });

  it('bestätigt das erfolgreiche Anlegen grün', async () => {
    const { component, toast, created } = createComponent({ data: item, error: null });

    await component.onSubmit();

    expect(created.emit).toHaveBeenCalledOnce();
    expect(toast.toasts()[0]).toMatchObject({
      type: 'success',
      title: 'Artikel wurde angelegt.',
    });
  });

  it('bestätigt eine erfolgreiche Artikeländerung und schließt danach', async () => {
    const { component, toast, closed } = createComponent({ data: item, error: null }, item);

    await component.onSubmit();

    expect(closed.emit).toHaveBeenCalledOnce();
    expect(toast.toasts()[0]).toMatchObject({
      type: 'success',
      title: 'Artikel wurde aktualisiert.',
    });
  });

  it('hält den Dialog bei einer fehlgeschlagenen Artikeländerung offen', async () => {
    const failure = new Error('Änderung fehlgeschlagen');
    const { component, toast, closed } = createComponent({ data: null, error: failure }, item);

    await component.onSubmit();

    expect(closed.emit).not.toHaveBeenCalled();
    expect(toast.toasts()[0]).toMatchObject({
      type: 'error',
      title: 'Artikel konnte nicht aktualisiert werden.',
      description: failure.message,
      persistent: true,
    });
  });

  it('meldet einen Bildfehler nach erfolgreichem Anlegen als Warnung', async () => {
    const { component, toast, closed } = createComponent({ data: item, error: null });
    component.selectedImageFile.set(new File(['bild'], 'artikel.jpg', { type: 'image/jpeg' }));
    Object.assign(component, {
      mediaService: {
        uploadItemMedia: vi.fn(async () => ({
          data: null,
          error: new Error('Upload fehlgeschlagen'),
        })),
      },
    });

    await component.onSubmit();

    expect(closed.emit).toHaveBeenCalledOnce();
    expect(toast.toasts()[0]).toMatchObject({
      type: 'warning',
      title: 'Artikel wurde angelegt.',
      description: 'Das Bild konnte nicht hochgeladen werden.',
    });
  });

  it('erzeugt bei einem bereits zentral gemeldeten Speicherfehler keinen zweiten Toast', async () => {
    const { component, toast, syncStatus } = createComponent({ data: null, error: null });
    const centralError = syncStatus.report('Erstellen des Artikels', new Error('offline'));
    Object.assign(component, {
      inventoryService: {
        createItem: vi.fn(async () => ({ data: null, error: centralError })),
      },
    });

    await component.onSubmit();

    expect(toast.toasts()).toEqual([]);
  });

  it('erzeugt bei einem zentral gemeldeten Bildfehler keine zusätzliche Warnung', async () => {
    const { component, toast, syncStatus } = createComponent({ data: item, error: null });
    component.selectedImageFile.set(new File(['bild'], 'artikel.jpg', { type: 'image/jpeg' }));
    Object.assign(component, {
      mediaService: {
        uploadItemMedia: vi.fn(async () => ({
          data: null,
          error: syncStatus.report('Hochladen des Bildes', new Error('offline')),
        })),
      },
    });

    await component.onSubmit();

    expect(syncStatus.failures()).toHaveLength(1);
    expect(toast.toasts()).toEqual([]);
  });

  it('schließt nach partiellem Mehrfachanlegen mit genauen Anzahlen und ohne Bild-Upload', async () => {
    const { component, inventoryService, mediaService, toast, created, closed } = createComponent({
      data: item,
      error: null,
    });
    const secondItem = { ...item, id: '55555555-5555-4555-8555-555555555555' };
    inventoryService.createItem
      .mockResolvedValueOnce({ data: item, error: null })
      .mockResolvedValueOnce({ data: null, error: new Error('Zweiter Artikel fehlgeschlagen') })
      .mockResolvedValueOnce({ data: secondItem, error: null });
    component.form.controls.count.setValue(3);
    component.selectedImageFile.set(new File(['bild'], 'artikel.jpg', { type: 'image/jpeg' }));

    await component.onSubmit();

    expect(created.emit).toHaveBeenCalledOnce();
    expect(closed.emit).toHaveBeenCalledOnce();
    expect(mediaService.uploadItemMedia).not.toHaveBeenCalled();
    expect(toast.toasts()).toHaveLength(1);
    expect(toast.toasts()[0]).toMatchObject({
      type: 'warning',
      title: '2 von 3 Artikeln wurden angelegt.',
      description: '1 Artikel konnte nicht angelegt werden. Das Bild wurde nicht hochgeladen.',
    });
  });

  it('erzeugt bei einem zentral gemeldeten Teilfehler keinen zweiten Warn-Toast', async () => {
    const { component, inventoryService, syncStatus, toast, closed } = createComponent({
      data: item,
      error: null,
    });
    inventoryService.createItem
      .mockResolvedValueOnce({ data: item, error: null })
      .mockResolvedValueOnce({
        data: null,
        error: syncStatus.report('Speichern des Artikels', new Error('offline')),
      });
    component.form.controls.count.setValue(2);

    await component.onSubmit();

    expect(closed.emit).toHaveBeenCalledOnce();
    expect(syncStatus.failures()).toHaveLength(1);
    expect(toast.toasts()).toEqual([]);
  });

  it('fasst gleiche zentral gemeldete Fehler eines Mehrfachanlegens zusammen', async () => {
    const { component, inventoryService, syncStatus, toast } = createComponent({
      data: null,
      error: null,
    });
    const reportWithAction = syncStatus.report.bind(syncStatus) as (
      operation: string,
      cause: unknown,
      action?: unknown,
    ) => Error;
    inventoryService.createItem.mockImplementation(async (_payload: unknown, action?: unknown) => ({
      data: null,
      error: reportWithAction('Speichern des Artikels', new Error('offline'), action),
    }));
    component.form.controls.count.setValue(3);

    await component.onSubmit();

    expect(syncStatus.failures()).toHaveLength(1);
    expect(toast.toasts()).toEqual([]);
  });

  it('zählt in einem gemischten Mehrfachanlegen nur lokale Fehler in der Warnung', async () => {
    const { component, inventoryService, syncStatus, toast } = createComponent({
      data: item,
      error: null,
    });
    const reportWithAction = syncStatus.report.bind(syncStatus) as (
      operation: string,
      cause: unknown,
      action?: unknown,
    ) => Error;
    inventoryService.createItem
      .mockResolvedValueOnce({ data: item, error: null })
      .mockImplementationOnce(async (_payload: unknown, action?: unknown) => ({
        data: null,
        error: reportWithAction('Speichern des Artikels', new Error('offline'), action),
      }))
      .mockImplementationOnce(async (_payload: unknown, action?: unknown) => ({
        data: null,
        error: reportWithAction('Speichern des Artikels', new Error('offline'), action),
      }))
      .mockResolvedValueOnce({ data: null, error: new Error('Titel ist ungültig') });
    component.form.controls.count.setValue(4);

    await component.onSubmit();

    expect(syncStatus.failures()).toHaveLength(1);
    expect(toast.toasts()).toHaveLength(1);
    expect(toast.toasts()[0]).toMatchObject({
      type: 'warning',
      title: '1 von 4 Artikeln wurde angelegt.',
      description: '1 Artikel konnte nicht angelegt werden.',
      persistent: false,
    });
  });

  it('fängt einen geworfenen Create-Fehler ab und setzt den Dialog-Lifecycle zurück', async () => {
    const { component, inventoryService, syncStatus, toast, closed } = createComponent({
      data: null,
      error: null,
    });
    let action: SyncFailureAction | undefined;
    inventoryService.createItem.mockImplementation(
      async (_payload: unknown, batchAction?: unknown) => {
        action = batchAction as SyncFailureAction | undefined;
        syncStatus.report('Speichern des Artikels', new Error('offline'), action);
        throw new Error('Create abgebrochen');
      },
    );

    await expect(component.onSubmit()).resolves.toBeUndefined();

    expect(component.isSubmitting()).toBe(false);
    expect(component.errorMessage()).toBe('Create abgebrochen');
    expect(closed.emit).not.toHaveBeenCalled();
    expect(toast.toasts()[0]).toMatchObject({
      type: 'error',
      title: 'Artikel konnte nicht gespeichert werden.',
      description: 'Create abgebrochen',
      persistent: true,
    });

    const syncId = syncStatus.failures()[0].id;
    syncStatus.dismiss(syncId);
    syncStatus.report('Speichern des Artikels', new Error('offline'), action);

    expect(syncStatus.failures()).toHaveLength(1);
  });
});

describe('Paketinhalt bearbeiten', () => {
  it.each([null, 0])(
    'speichert Kosten %s unverändert und behält die Herkunft bei',
    async (cost) => {
      const content = {
        ...item,
        allocated_purchase_cost: cost,
        purchase_id: 'purchase',
        source_package_line_id: 'package',
      };
      const { component, inventoryService } = createComponent(
        { data: content, error: null },
        content,
      );
      component.form.patchValue({
        allocated_purchase_cost: cost,
        purchase_id: 'other',
        title: 'Bearbeiteter Schuh',
      });
      await component.onSubmit();
      expect(inventoryService.updateItem).toHaveBeenCalledWith(
        content.id,
        expect.objectContaining({
          title: 'Bearbeiteter Schuh',
          allocated_purchase_cost: cost,
          purchase_id: 'purchase',
        }),
      );
      expect(inventoryService.createItem).not.toHaveBeenCalled();
    },
  );
});

describe('ItemCreateModalComponent – Kategorie und Marke', () => {
  it('speichert beim Anlegen die gewählten Verweise', async () => {
    const { component, inventoryService } = createComponent({ data: item, error: null });
    component.form.patchValue({ category_id: 'el-6-6', brand_id: 'brand-1' });

    await component.onSubmit();

    expect(inventoryService.createItem.mock.calls[0][0]).toMatchObject({
      categoryId: 'el-6-6',
      brandId: 'brand-1',
    });
  });

  it('leert beim Bearbeiten entfernte Verweise ausdrücklich', async () => {
    const { component, inventoryService } = createComponent(
      { data: item, error: null },
      {
        ...item,
        category_id: 'el-6-6',
        brand_id: 'brand-1',
      },
    );

    await component.onSubmit();

    expect(inventoryService.updateItem).toHaveBeenCalledWith(
      item.id,
      expect.objectContaining({ categoryId: null, brandId: null }),
    );
  });

  it('gibt erkannte Texte nur als Vorschlag weiter', async () => {
    const { component } = createComponent({ data: item, error: null });
    Object.assign(component, {
      isAiLoading: signal(false),
      aiService: {
        identifyProduct: vi.fn(async () => ({
          cleanTitle: 'Nintendo Switch',
          brand: 'Nintendo',
          model: null,
          category: 'Gaming & Konsolen',
          condition: 'used',
        })),
      },
    });

    await component.onAiAutofill();

    expect(component.categorySuggestion()).toBe('Gaming & Konsolen');
    expect(component.brandSuggestion()).toBe('Nintendo');
    expect(component.form.getRawValue()).toMatchObject({ category_id: null, brand_id: null });
  });
});
