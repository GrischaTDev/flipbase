import type { Routes } from '@angular/router';
import { unsavedEntryGuard } from '../../core/guards/unsaved-entry.guard';
import { preparedPage } from '../../layout/prepared-page.resolver';
import { MASTER_DATA_SECTIONS } from './master-data-view';

export const MASTER_DATA_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'brands' },
  ...MASTER_DATA_SECTIONS.map((section) => ({
    path: section.id,
    title: `${section.label} – Stammdaten`,
    data: { masterDataSection: section.id, unsavedEntryLocked: false },
    canDeactivate: [unsavedEntryGuard],
    resolve: preparedPage(() =>
      import('./preload-master-data-section').then((m) => m.preloadMasterDataSection(section.id)),
    ),
    loadComponent: () => import('./master-data.component').then((m) => m.MasterDataComponent),
  })),
  { path: '**', redirectTo: 'brands' },
];
