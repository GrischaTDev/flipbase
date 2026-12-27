import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { saleDraftKey } from '../../models/sale-draft.models';
import { SaleDraftService } from '../../services/sale-draft.service';
import { SaleCreateComponent } from './sale-create.component';

describe('SaleCreateComponent', () => {
  it('kehrt nach einer Inventar-Vorbelegung zum aufrufenden Bereich zurück', () => {
    const navigateByUrl = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Router,
          useValue: {
            getCurrentNavigation: () => ({ extras: { state: { returnUrl: '/inventory' } } }),
            navigateByUrl,
          },
        },
      ],
    });

    const component = TestBed.runInInjectionContext(() => new SaleCreateComponent());
    component.returnToSales();

    expect(navigateByUrl).toHaveBeenCalledWith('/inventory');
  });

  it('kehrt nach einem Artikelverkauf zur Bestandsansicht zurück', () => {
    const navigateByUrl = vi.fn();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Router,
          useValue: {
            getCurrentNavigation: () => ({
              extras: { state: { returnUrl: '/catalog?view=stock' } },
            }),
            navigateByUrl,
          },
        },
      ],
    });

    const component = TestBed.runInInjectionContext(() => new SaleCreateComponent());
    component.returnToSales();

    expect(navigateByUrl).toHaveBeenCalledWith('/catalog?view=stock');
  });

  it('ignoriert fremde Rücksprungziele und kehrt zur Verkaufsliste zurück', () => {
    const navigateByUrl = vi.fn();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Router,
          useValue: {
            getCurrentNavigation: () => ({
              extras: { state: { returnUrl: 'https://example.com' } },
            }),
            navigateByUrl,
          },
        },
      ],
    });

    const component = TestBed.runInInjectionContext(() => new SaleCreateComponent());
    component.returnToSales();

    expect(navigateByUrl).toHaveBeenCalledWith('/sales');
  });

  it('öffnet einen vorbereiteten Entwurf ohne Ladehinweis', async () => {
    const draft = { id: 'draft-1', title: 'Jacke' };
    const get = vi.fn();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: Router, useValue: { getCurrentNavigation: () => null } },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap({ draft: draft.id }) } },
        },
        {
          provide: WorkspaceService,
          useValue: { currentWorkspace: signal({ id: 'workspace-1' }) },
        },
        { provide: SaleDraftService, useValue: { get } },
      ],
    });
    await TestBed.inject(PreparedReadService).prepare(
      saleDraftKey(draft.id),
      async () => draft,
      () => true,
    );

    const component = TestBed.runInInjectionContext(() => new SaleCreateComponent());
    TestBed.tick();

    expect(component.draft()).toBe(draft);
    expect(component.draftLoading()).toBe(false);
    expect(get).not.toHaveBeenCalled();
  });
});
