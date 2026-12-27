import '@angular/compiler';
import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, expect, it, vi } from 'vitest';
import { AuthService } from '../../../../core/services/auth.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { StoreOrderListService } from '../../services/store-order-list.service';
import { preloadStoreOrders } from './preload-store-orders';
import { StoreOrdersComponent } from './store-orders.component';

const confirmed = signal(false);
const error = signal('');
const loadOrders = vi.fn();

beforeEach(() => {
  confirmed.set(false);
  error.set('');
  loadOrders.mockReset().mockImplementation(async () => confirmed.set(true));
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { currentUser: signal({ id: 'user-1' }) } },
      { provide: WorkspaceService, useValue: { currentWorkspace: signal({ id: 'ws-1' }) } },
      { provide: StoreOrderListService, useValue: { loadOrders, confirmed, error } },
    ],
  });
});

async function prepareAndOpen(): Promise<void> {
  await preloadStoreOrders(TestBed.inject(Injector), {
    withImages: true,
    isCurrent: () => true,
    params: {},
  });
  TestBed.runInInjectionContext(() => new StoreOrdersComponent());
  TestBed.tick();
}

it('nutzt gerade vorbereitete Bestellungen ohne zweiten Abruf', async () => {
  await prepareAndOpen();
  expect(loadOrders).toHaveBeenCalledTimes(1);
});

it('liest nach einem Fehler der Vorbereitung auf der Seite erneut', async () => {
  loadOrders.mockImplementation(async () => error.set('offline'));
  await prepareAndOpen();
  expect(loadOrders).toHaveBeenCalledTimes(2);
});
