import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceRole } from '../../../../core/models/flipbase.models';
import { BusinessEventService } from '../../../../core/services/business-event.service';
import { InventoryService } from '../../../../core/services/inventory.service';
import { PurchaseService } from '../../../../core/services/purchase.service';
import { SalesService } from '../../../../core/services/sales.service';
import { WorkspaceMemberService } from '../../../../core/services/workspace-member.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { AuditExportService } from '../../services/audit-export.service';
import { ExportService } from '../../services/export.service';
import { AuditPrintComponent } from '../audit-print/audit-print.component';
import { preloadAuditPrint } from '../audit-print/preload-audit-print';
import { DataAndAuditComponent } from './data-and-audit.component';
import { preloadDataAndAudit } from './preload-data-and-audit';

const event = {
  id: 'event-1',
  workspaceId: 'workspace-1',
  entityType: 'sale',
  entityId: 'sale-1',
  eventType: 'sale_finalized',
  eventLabel: 'Verkauf abgeschlossen',
  actorId: null,
  reason: null,
  changes: {},
  createdAt: '2026-08-31T12:00:00.000Z',
};

function setup(role: WorkspaceRole, query: Record<string, string> = {}) {
  const queryParamMap = convertToParamMap(query);
  const loaded = signal(false);
  const listEvents = vi.fn().mockResolvedValue({ events: [event], nextCursor: null });
  TestBed.configureTestingModule({
    providers: [
      {
        provide: Router,
        useValue: { currentNavigation: signal({ finalUrl: { queryParamMap } }) },
      },
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap } } },
      {
        provide: WorkspaceService,
        useValue: { currentWorkspace: signal({ id: 'workspace-1' }) },
      },
      {
        provide: WorkspaceMemberService,
        useValue: {
          members: signal([]),
          isCurrentWorkspaceLoaded: loaded,
          currentUserRole: signal(role),
        },
      },
      { provide: BusinessEventService, useValue: { listEvents } },
      ...[AuditExportService, ExportService, PurchaseService, InventoryService, SalesService].map(
        (provide) => ({ provide, useValue: {} }),
      ),
    ],
  });
  const preparation = { withImages: true, isCurrent: () => true, params: {} };
  return { injector: TestBed.inject(Injector), loaded, listEvents, preparation };
}

describe('Vorbereitung von Prüfprotokoll und Druckansicht', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('liest erst mit bekannter Rolle und zeigt den gefilterten Stand sofort', async () => {
    const { injector, loaded, listEvents, preparation } = setup('admin', { entity: 'sale' });
    const prepared = preloadDataAndAudit(injector, preparation);
    TestBed.tick();
    expect(listEvents).not.toHaveBeenCalled();
    loaded.set(true);
    TestBed.tick();
    await prepared;

    const component = TestBed.runInInjectionContext(() => new DataAndAuditComponent());
    TestBed.tick();
    expect(component.events()).toEqual([event]);
    expect(component.confirmed()).toBe(true);
    expect(component.isLoading()).toBe(false);
    expect(listEvents).toHaveBeenCalledExactlyOnceWith({
      workspaceId: 'workspace-1',
      entityType: 'sale',
      pageSize: 50,
    });
  });

  it('teilt einen noch laufenden Abruf mit der geöffneten Seite', async () => {
    const { injector, loaded, listEvents, preparation } = setup('owner');
    let answer!: (page: unknown) => void;
    listEvents.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    loaded.set(true);
    const prepared = preloadDataAndAudit(injector, preparation);
    TestBed.tick();
    await vi.waitFor(() => expect(listEvents).toHaveBeenCalledOnce());
    const component = TestBed.runInInjectionContext(() => new DataAndAuditComponent());
    TestBed.tick();
    expect(component.isLoading()).toBe(true);
    answer({ events: [event], nextCursor: null });
    await prepared;
    await vi.waitFor(() => expect(component.events()).toEqual([event]));
    expect(listEvents).toHaveBeenCalledOnce();
  });

  it('liest das Protokoll ohne passende Rolle weder vor noch beim Öffnen', async () => {
    const { injector, loaded, listEvents, preparation } = setup('member');
    loaded.set(true);
    const prepared = Promise.all([
      preloadDataAndAudit(injector, preparation),
      preloadAuditPrint(injector, preparation),
    ]);
    TestBed.tick();
    await prepared;
    const component = TestBed.runInInjectionContext(() => new DataAndAuditComponent());
    TestBed.tick();
    expect(component.error()).toContain('Buchhaltungsrolle erforderlich');
    expect(listEvents).not.toHaveBeenCalled();
  });

  it('zeigt die Druckansicht sofort und meldet vor den Mitgliedern keine Sperre', async () => {
    const { injector, loaded, listEvents, preparation } = setup('owner');
    const early = TestBed.runInInjectionContext(() => new AuditPrintComponent());
    TestBed.tick();
    expect(early.error()).toBeNull();
    expect(early.isLoading()).toBe(true);

    loaded.set(true);
    TestBed.tick();
    await vi.waitFor(() => expect(early.events()).toHaveLength(1));
    listEvents.mockClear();

    const prepared = preloadAuditPrint(injector, preparation);
    TestBed.tick();
    await prepared;
    const component = TestBed.runInInjectionContext(() => new AuditPrintComponent());
    TestBed.tick();
    expect(component.events()).toHaveLength(1);
    expect(component.isLoading()).toBe(false);
    expect(listEvents).toHaveBeenCalledOnce();
  });
});
