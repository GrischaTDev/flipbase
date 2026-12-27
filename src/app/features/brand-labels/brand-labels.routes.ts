import type { Routes } from '@angular/router';
import { operatorGuard } from '../../core/guards/operator.guard';
import { unsavedEntryGuard } from '../../core/guards/unsaved-entry.guard';
import { preparedPage } from '../../layout/prepared-page.resolver';

export const brandLabelRoutes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    resolve: preparedPage(
      () => import('./preload-label-pages').then((module) => module.preloadLabelLibrary),
      { everyTime: true },
    ),
    loadComponent: () =>
      import('./pages/label-library/label-library.component').then(
        (module) => module.LabelLibraryComponent,
      ),
  },
  {
    path: 'sizes',
    pathMatch: 'full',
    resolve: preparedPage(
      () => import('./preload-size-pages').then((module) => module.preloadPublishedSizes),
      { everyTime: true },
    ),
    loadComponent: () =>
      import('./pages/clothing-size-guide/clothing-size-guide.component').then(
        (module) => module.ClothingSizeGuideComponent,
      ),
  },
  {
    path: 'sizes/references',
    pathMatch: 'full',
    resolve: preparedPage(
      () => import('./preload-size-pages').then((module) => module.preloadSizeReferences),
      { everyTime: true },
    ),
    loadComponent: () =>
      import('./pages/size-library/size-library.component').then(
        (module) => module.SizeLibraryComponent,
      ),
  },
  {
    path: 'admin',
    pathMatch: 'full',
    canActivate: [operatorGuard],
    canDeactivate: [unsavedEntryGuard],
    resolve: preparedPage(
      () => import('./preload-label-admin-pages').then((module) => module.preloadLabelAdmin),
      { everyTime: true },
    ),
    loadComponent: () =>
      import('./pages/label-admin/label-admin.component').then(
        (module) => module.LabelAdminComponent,
      ),
  },
  {
    path: 'admin/brands',
    canActivate: [operatorGuard],
    canDeactivate: [unsavedEntryGuard],
    resolve: preparedPage(
      () => import('./preload-label-admin-pages').then((module) => module.preloadLabelBrands),
      { everyTime: true },
    ),
    loadComponent: () =>
      import('./pages/label-brands/label-brands.component').then(
        (module) => module.LabelBrandsComponent,
      ),
  },
  {
    path: 'admin/images',
    canActivate: [operatorGuard],
    canDeactivate: [unsavedEntryGuard],
    resolve: preparedPage(
      () =>
        import('./preload-label-admin-pages').then((module) => module.preloadLabelImageManagement),
      { everyTime: true },
    ),
    loadComponent: () =>
      import('./pages/label-images/label-images.component').then(
        (module) => module.LabelImagesComponent,
      ),
  },
  {
    path: 'admin/sizes',
    canActivate: [operatorGuard],
    canDeactivate: [unsavedEntryGuard],
    data: { admin: true },
    resolve: preparedPage(
      () => import('./preload-size-pages').then((module) => module.preloadSizeManagement),
      { everyTime: true },
    ),
    loadComponent: () =>
      import('./pages/size-library/size-library.component').then(
        (module) => module.SizeLibraryComponent,
      ),
  },
  {
    path: 'admin/labels/:id',
    canActivate: [operatorGuard],
    canDeactivate: [unsavedEntryGuard],
    resolve: preparedPage(
      () => import('./preload-label-admin-pages').then((module) => module.preloadLabelEditor),
      { everyTime: true },
    ),
    loadComponent: () =>
      import('./pages/label-editor/label-editor.component').then(
        (module) => module.LabelEditorComponent,
      ),
  },
  {
    path: ':brand/:label',
    resolve: preparedPage(
      () => import('./preload-label-pages').then((module) => module.preloadLabelDetail),
      { everyTime: true },
    ),
    loadComponent: () =>
      import('./pages/label-detail/label-detail.component').then(
        (module) => module.LabelDetailComponent,
      ),
  },
];
