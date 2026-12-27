import '@angular/compiler';
import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { ExpenseService } from '../../core/services/expense.service';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { EXPENSES_PAGE_PREPARED, preloadExpensesPage } from './preload-expenses-page';
import { ExpenseCategoryService } from './services/expense-category.service';
import { ExpenseDocumentService } from './services/expense-document.service';

describe('Ausgaben vorbereiten', () => {
  const readContext = signal<object>({ workspaceId: 'ws-1' });
  const loadCategories = vi.fn();
  const loadDocuments = vi.fn();
  const ensureLoaded = vi.fn();

  beforeEach(() => {
    readContext.set({ workspaceId: 'ws-1' });
    loadCategories.mockReset().mockResolvedValue(true);
    loadDocuments.mockReset().mockResolvedValue(true);
    ensureLoaded.mockReset().mockResolvedValue(undefined);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { currentUser: signal({ id: 'user-1' }) } },
        {
          provide: WorkspaceService,
          useValue: { readContext, currentWorkspace: signal({ id: 'ws-1' }) },
        },
        {
          provide: ExpenseService,
          useValue: {
            ensureCurrentWorkspaceLoaded: ensureLoaded,
            loadedWorkspaceId: signal('ws-1'),
            loadError: signal(null),
            expenses: signal([{ id: 'expense-1' }]),
          },
        },
        { provide: ExpenseCategoryService, useValue: { load: loadCategories } },
        { provide: ExpenseDocumentService, useValue: { loadSummaryForExpenses: loadDocuments } },
      ],
    });
  });

  const prepare = () => {
    const context = readContext();
    return preloadExpensesPage(TestBed.inject(Injector), {
      withImages: true,
      isCurrent: () => readContext() === context,
      params: {},
    });
  };
  const prepared = () =>
    TestBed.inject(PreparedReadService).take(EXPENSES_PAGE_PREPARED)?.value ?? null;

  it('übergibt Ausgaben, Kategorien und Belege als vollständig gelesen', async () => {
    await prepare();
    expect(loadDocuments).toHaveBeenCalledWith(['expense-1']);
    expect(prepared()).toBe(true);
  });

  it('überlässt der Seite nach einem Teilfehler das erneute Laden', async () => {
    loadCategories.mockResolvedValue(false);
    await prepare();
    expect(prepared()).toBe(false);
  });

  it('verwirft die Vorbereitung nach einem Kontowechsel', async () => {
    ensureLoaded.mockImplementation(async () => readContext.set({ workspaceId: 'ws-2' }));
    await prepare();
    expect(prepared()).toBeNull();
  });
});
