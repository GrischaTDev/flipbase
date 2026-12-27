import '@angular/compiler';
import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { BrandService } from '../../core/services/brand.service';
import { SalePlatformsService } from '../../core/services/sale-platforms.service';
import { SourcesService } from '../../core/services/sources.service';
import { TablePreferencesService } from '../../core/services/table-preferences.service';
import { UnsavedEntryLockService } from '../../core/services/unsaved-entry-lock.service';
import { WorkspaceMemberService } from '../../core/services/workspace-member.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { ToastService } from '../../shared/components/toast/toast.service';
import { MasterDataComponent } from './master-data.component';
import { preloadMasterDataSection } from './preload-master-data-section';

describe('Stammdaten vorbereiten', () => {
  const readContext = signal<object>({ workspaceId: 'ws-1' });
  const confirmed = signal(false);
  const loadError = signal<Error | null>(null);
  const roleLoaded = signal(false);
  const reload = vi.fn();

  beforeEach(() => {
    readContext.set({ workspaceId: 'ws-1' });
    confirmed.set(false);
    loadError.set(null);
    roleLoaded.set(true);
    reload.mockReset().mockImplementation(async () => confirmed.set(true));
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { currentUser: signal({ id: 'user-1' }) } },
        {
          provide: WorkspaceService,
          useValue: { readContext, currentWorkspace: signal({ id: 'ws-1' }) },
        },
        {
          provide: WorkspaceMemberService,
          useValue: { currentUserRole: signal('owner'), isCurrentWorkspaceLoaded: roleLoaded },
        },
        {
          provide: BrandService,
          useValue: { brands: signal([{ id: 'b1', name: 'Nike' }]), confirmed, loadError, reload },
        },
        { provide: SourcesService, useValue: {} },
        { provide: SalePlatformsService, useValue: { saving: signal(false) } },
        { provide: TablePreferencesService, useValue: {} },
        { provide: UnsavedEntryLockService, useValue: { acquire: () => () => undefined } },
        { provide: ToastService, useValue: {} },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { data: { masterDataSection: 'brands' } } },
        },
      ],
    });
  });

  const prepare = () => {
    const context = readContext();
    return preloadMasterDataSection('brands')(TestBed.inject(Injector), {
      withImages: true,
      isCurrent: () => readContext() === context,
      params: {},
    });
  };

  function open(): MasterDataComponent {
    const component = TestBed.runInInjectionContext(() => new MasterDataComponent());
    TestBed.tick();
    return component;
  }

  it('wartet auf die Rolle und öffnet die Marken ohne zweiten Abruf', async () => {
    roleLoaded.set(false);
    let finished = false;
    const preparing = prepare().then(() => (finished = true));
    await vi.waitFor(() => expect(confirmed()).toBe(true));
    TestBed.tick();
    expect(finished).toBe(false);
    roleLoaded.set(true);
    TestBed.tick();
    await preparing;

    const component = open();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(component.confirmed()).toBe(true);
    expect(component.loading()).toBe(false);
    expect(component.canEdit()).toBe(true);
  });

  it('lässt bekannte Marken beim Erneuern im Hintergrund bedienbar', () => {
    confirmed.set(true);
    reload.mockReturnValue(new Promise(() => undefined));
    const component = open();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(component.awaitingEntries()).toBe(false);
    component.create();
    expect(component.dialogMode()).toBe('create');
  });

  it('liest nach einem Fehler oder Kontowechsel auf der Seite neu', async () => {
    reload.mockImplementationOnce(async () => loadError.set(new Error('offline')));
    await Promise.all([prepare(), Promise.resolve().then(() => TestBed.tick())]);
    open();
    expect(reload).toHaveBeenCalledTimes(2);

    loadError.set(null);
    await Promise.all([prepare(), Promise.resolve().then(() => TestBed.tick())]);
    readContext.set({ workspaceId: 'ws-2' });
    open();
    expect(reload.mock.calls.length).toBeGreaterThanOrEqual(4);
  });
});
