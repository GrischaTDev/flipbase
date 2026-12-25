import '@angular/compiler';
import { convertToParamMap } from '@angular/router';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { signal } from '@angular/core';
import { Sale, WorkspaceRole } from '../../../../core/models/flipbase.models';
import {
  auditFiltersFromQueryParams,
  canExportAuditData,
  DataAndAuditComponent,
  resolveAuditAccessState,
  toBusinessEventFilter,
} from './data-and-audit.component';

describe('Daten & Protokolle', () => {
  const previousTimezone = process.env['TZ'];

  beforeAll(() => {
    process.env['TZ'] = 'Europe/Berlin';
  });

  afterAll(() => {
    if (previousTimezone === undefined) delete process.env['TZ'];
    else process.env['TZ'] = previousTimezone;
  });

  it('liest nur gültige, wiederherstellbare Filter aus der URL', () => {
    const filters = auditFiltersFromQueryParams(
      convertToParamMap({
        from: '2026-08-01',
        to: '2026-08-31',
        actor: 'user-1',
        entity: 'sale',
        event: 'sale_finalized',
        pageSize: '500',
      }),
    );

    expect(filters).toEqual({
      from: '2026-08-01',
      to: '2026-08-31',
      actorId: 'user-1',
      entityType: 'sale',
      eventType: 'sale_finalized',
      pageSize: 100,
    });
  });

  it('wandelt sommerliche lokale Tagesgrenzen für Protokoll und ZIP DST-sicher in UTC um', () => {
    expect(
      toBusinessEventFilter('workspace-1', {
        from: '2026-08-01',
        to: '2026-08-31',
        actorId: '',
        entityType: '',
        eventType: '',
        pageSize: 50,
      }),
    ).toEqual({
      workspaceId: 'workspace-1',
      from: '2026-07-31T22:00:00.000Z',
      to: '2026-08-31T21:59:59.999Z',
      pageSize: 50,
    });
  });

  it('wandelt winterliche lokale Tagesgrenzen DST-sicher in UTC um', () => {
    expect(
      toBusinessEventFilter('workspace-1', {
        from: '2026-01-15',
        to: '2026-01-15',
        actorId: '',
        entityType: '',
        eventType: '',
        pageSize: 25,
      }),
    ).toEqual({
      workspaceId: 'workspace-1',
      from: '2026-01-14T23:00:00.000Z',
      to: '2026-01-15T22:59:59.999Z',
      pageSize: 25,
    });
  });

  it.each([
    [false, null, 'loading'],
    [true, 'owner', 'authorized'],
    [true, 'admin', 'authorized'],
    [true, 'accountant', 'authorized'],
    [true, 'member', 'forbidden'],
    [true, null, 'forbidden'],
  ] as const)(
    'unterscheidet Rollen-Ladezustand %s / %s als %s',
    (membershipLoaded, role, expected) => {
      expect(resolveAuditAccessState(membershipLoaded, role)).toBe(expected);
    },
  );

  it.each<[WorkspaceRole | null, boolean]>([
    ['owner', true],
    ['admin', true],
    ['accountant', true],
    ['member', false],
    [null, false],
  ])('erteilt der Rolle %s den erwarteten globalen Exportzugriff', (role, expected) => {
    expect(canExportAuditData(role)).toBe(expected);
  });
  function salesCsvExport(requireAllSales: (workspaceId: string) => Promise<readonly Sale[]>) {
    const component = Object.create(DataAndAuditComponent.prototype) as DataAndAuditComponent;
    const workspace = signal<{ id: string } | null>({ id: 'workspace-1' });
    const downloadFile = vi.fn();
    const showError = vi.fn();
    Object.assign(component, {
      workspaceService: { currentWorkspace: workspace },
      salesService: { requireAllSales },
      csvExportService: {
        generateSalesCsv: (sales: readonly Sale[]) => `${sales.length} Verkäufe`,
        downloadFile,
      },
      isLoadingSalesCsv: signal(false),
      toast: { error: showError },
    });
    return { component, downloadFile, showError, workspace };
  }

  it('exportiert alle Verkäufe und startet bei einem Doppelklick nur einen Export', async () => {
    const sales = Array.from({ length: 3000 }, () => ({}) as Sale);
    const requireAllSales = vi.fn(async () => sales);
    const { component, downloadFile } = salesCsvExport(requireAllSales);

    await Promise.all([component.downloadSalesCsv(), component.downloadSalesCsv()]);

    expect(requireAllSales).toHaveBeenCalledExactlyOnceWith('workspace-1');
    expect(downloadFile).toHaveBeenCalledExactlyOnceWith(
      '3000 Verkäufe',
      'flipbase-verkaeufe.csv',
      'text/csv;charset=utf-8;',
    );
    expect(component.isLoadingSalesCsv()).toBe(false);
  });

  it('erstellt bei einem Ladefehler oder Kontowechsel keine Verkaufsdatei', async () => {
    const failed = salesCsvExport(async () => {
      throw new Error('offline');
    });
    await failed.component.downloadSalesCsv();
    expect(failed.downloadFile).not.toHaveBeenCalled();
    expect(failed.showError).toHaveBeenCalledOnce();

    const switched = salesCsvExport(async () => {
      switched.workspace.set({ id: 'workspace-2' });
      return [];
    });
    await switched.component.downloadSalesCsv();
    expect(switched.downloadFile).not.toHaveBeenCalled();
    expect(switched.showError).not.toHaveBeenCalled();
  });

  it('hält Workspace-Aufbewahrung aus Daten & Protokolle heraus und bündelt Zusatzexporte', async () => {
    const template = await readFile(
      new URL('./data-and-audit.component.html', import.meta.url),
      'utf8',
    );

    expect(template).not.toContain('Aufbewahrung & Löschung');
    expect(template).not.toContain('<app-workspace-retention');
    expect(template).toContain('Weitere Exporte');
  });
});
