import type { Routes } from '@angular/router';

const loadComponent = () =>
  import('./public-contract-request.component').then((m) => m.PublicContractRequestComponent);

export const publicContractRoutes = [
  { path: 'kuendigen', title: 'Vertrag kündigen · Flipbase', loadComponent },
  {
    path: 'widerrufen',
    title: 'Vertrag widerrufen · Flipbase',
    data: { action: 'withdraw' },
    loadComponent,
  },
] satisfies Routes;
