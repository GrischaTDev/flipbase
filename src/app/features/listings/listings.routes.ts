import type { Routes } from '@angular/router';
import { unsavedEntryGuard } from '../../core/guards/unsaved-entry.guard';
import { preparedPage } from '../../layout/prepared-page.resolver';

export const LISTINGS_ROUTES: Routes = [
  {
    path: '',
    resolve: preparedPage(() =>
      import('./preload-listings-page').then((m) => m.preloadListingsPage),
    ),
    loadComponent: () =>
      import('./pages/listing-overview/listing-overview.component').then(
        (component) => component.ListingOverviewComponent,
      ),
  },
  {
    path: 'new',
    resolve: preparedPage(
      () => import('./preload-listing-editor').then((m) => m.preloadListingEditor),
      { everyTime: true },
    ),
    canDeactivate: [unsavedEntryGuard],
    loadComponent: () =>
      import('./pages/listing-editor/listing-editor.component').then(
        (component) => component.ListingEditorComponent,
      ),
  },
  {
    path: ':id',
    resolve: preparedPage(
      () => import('./preload-listing-editor').then((m) => m.preloadListingEditor),
      { everyTime: true },
    ),
    canDeactivate: [unsavedEntryGuard],
    loadComponent: () =>
      import('./pages/listing-editor/listing-editor.component').then(
        (component) => component.ListingEditorComponent,
      ),
  },
];
