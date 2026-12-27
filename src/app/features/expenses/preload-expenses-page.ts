import type { Injector } from '@angular/core';
import { ExpenseService } from '../../core/services/expense.service';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import type { PagePreparation } from '../../layout/page-preload.service';
import { ExpenseCategoryService } from './services/expense-category.service';
import { ExpenseDocumentService } from './services/expense-document.service';

/** `true`, wenn alle Angaben der Seite gerade vollständig gelesen wurden. */
export const EXPENSES_PAGE_PREPARED = 'expenses-page-prepared';

/** Liest dasselbe wie die Seite beim Öffnen, einschließlich der fälligen Serienausgaben. */
export async function preloadExpensesPage(
  injector: Injector,
  { isCurrent }: PagePreparation,
): Promise<void> {
  await injector
    .get(PreparedReadService)
    .prepare(EXPENSES_PAGE_PREPARED, () => readExpensesPage(injector), isCurrent);
}

async function readExpensesPage(injector: Injector): Promise<boolean> {
  const workspaceId = injector.get(WorkspaceService).currentWorkspace()?.id;
  if (!workspaceId) return false;
  const expenses = injector.get(ExpenseService);
  const [categoriesLoaded] = await Promise.all([
    injector.get(ExpenseCategoryService).load(),
    expenses.ensureCurrentWorkspaceLoaded(),
  ]);
  if (expenses.loadedWorkspaceId() !== workspaceId) return false;
  const documentsLoaded = await injector
    .get(ExpenseDocumentService)
    .loadSummaryForExpenses(expenses.expenses().map(({ id }) => id));
  return categoriesLoaded && documentsLoaded && !expenses.loadError();
}
