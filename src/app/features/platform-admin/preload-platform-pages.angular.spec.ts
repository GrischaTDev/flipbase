import { Injector, signal } from '@angular/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { SupabaseService } from '../../core/services/supabase.service';
import { ToastService } from '../../shared/components/toast/toast.service';
import { preloadCustomers } from './preload-platform-pages';
import {
  PARTNER_REPORT_KEY,
  PLATFORM_USERS_KEY,
  cloudAccountsKey,
} from './services/platform-page-reads';
import { PlatformUserService } from './services/platform-user.service';

describe('preloadCustomers', () => {
  afterEach(() => vi.unstubAllGlobals());

  function setup(list: () => Promise<unknown>) {
    const prepared = new PreparedReadService();
    const operator = signal(true);
    const cloudRequest = vi.fn(async () => Response.json({ accounts: 2 }));
    vi.stubGlobal('fetch', cloudRequest);
    const injector = Injector.create({
      providers: [
        { provide: PreparedReadService, useValue: prepared },
        { provide: PlatformOperatorService, useValue: { operator } },
        { provide: PlatformUserService, useValue: { list } },
        { provide: ToastService, useValue: {} },
        {
          provide: SupabaseService,
          useValue: {
            client: {
              functions: { invoke: async () => ({ data: { partners: [] }, error: null }) },
              auth: { getSession: async () => ({ data: { session: { access_token: 'test' } } }) },
            },
          },
        },
      ],
    });
    const preload = (params: Record<string, string>) =>
      preloadCustomers(injector, { withImages: true, isCurrent: () => true, params });
    return { prepared, operator, preload, cloudRequest };
  }

  it('bereitet Kundenliste, Bericht und beim Profil die Cloud-Konten vor', async () => {
    const { prepared, preload } = setup(async () => ['kunde']);
    await preload({ account: 'k1' });
    expect(prepared.take(PLATFORM_USERS_KEY)?.value).toEqual(['kunde']);
    expect(prepared.take(PARTNER_REPORT_KEY)?.value).toEqual({ partners: [] });
    expect(prepared.take(cloudAccountsKey('k1'))?.value).toEqual({ accounts: 2 });
  });

  it('behält bei einem Fehler die übrigen Antworten und blockiert das Öffnen nicht', async () => {
    const { prepared, preload, cloudRequest } = setup(() => Promise.reject(new Error('offline')));
    await expect(preload({})).resolves.toBeUndefined();
    expect(prepared.take(PLATFORM_USERS_KEY)).toBeNull();
    expect(prepared.take(PARTNER_REPORT_KEY)).not.toBeNull();
    expect(cloudRequest).not.toHaveBeenCalled();
  });

  it('verwirft alles, sobald das Betreiberrecht wegfällt', async () => {
    const { prepared, preload, operator } = setup(async () => ['kunde']);
    await preload({});
    operator.set(false);
    expect(prepared.take(PLATFORM_USERS_KEY)).toBeNull();
    expect(prepared.take(PARTNER_REPORT_KEY)).toBeNull();
  });
});
