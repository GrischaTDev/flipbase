import { Injector, signal } from '@angular/core';
import { Router, convertToParamMap } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { PlatformOperatorService } from '../../core/services/platform-operator.service';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { CommunityApiService } from './community-api.service';
import { SupportFaqService } from './faq/support-faq.service';
import { preloadCommunity } from './preload-community-page';

describe('preloadCommunity', () => {
  async function actions(
    base: string,
    area: string,
    { query = {}, url = '/dashboard', overview = {} } = {},
  ) {
    const request = vi.fn(async (action: string, _payload?: object) =>
      action === 'overview'
        ? { paid: true, profile: { id: 'p' }, permissions: ['feedback'], ...overview }
        : { items: [{ id: 5 }], more: false },
    );
    const injector = Injector.create({
      providers: [
        { provide: PreparedReadService, useFactory: () => new PreparedReadService(), deps: [] },
        { provide: PlatformOperatorService, useValue: { operator: signal(true) } },
        { provide: CommunityApiService, useValue: { request, profile: signal(null) } },
        { provide: SupportFaqService, useValue: { list: async () => [] } },
        {
          provide: Router,
          useValue: {
            url,
            currentNavigation: () => ({ finalUrl: { queryParamMap: convertToParamMap(query) } }),
          },
        },
      ],
    });
    await preloadCommunity(base)(injector, {
      withImages: true,
      isCurrent: () => true,
      params: { area },
    });
    return request.mock.calls.map(([action, payload]) => ({ action, payload }));
  }
  const names = async (...parameters: Parameters<typeof actions>) =>
    (await actions(...parameters)).map(({ action }) => action);

  it('liest Beiträge und Meldungen nur als Liste, weil Einzelansichten als gesehen gelten', async () => {
    await expect(
      names('/admin/community', 'feedback', { query: { target: '7' } }),
    ).resolves.toEqual(['overview', 'feedback_list', 'feedback_counts']);
    await expect(names('/admin/community', 'reports', { query: { target: '7' } })).resolves.toEqual(
      ['overview', 'chat_reports'],
    );
  });

  it('öffnet für Teamkonten den ersten freigegebenen Bereich', async () => {
    await expect(names('/team/community', 'home')).resolves.toEqual([
      'overview',
      'feedback_list',
      'feedback_counts',
    ]);
  });

  it('bereitet das verlinkte Gespräch vor und ohne Abo keinen Chat', async () => {
    const calls = await actions('/community', 'chat', {
      query: { target: 'peer', direct: '1', message: '9' },
    });
    expect(calls.at(-1)).toEqual({
      action: 'chat_read',
      payload: { aroundId: 9, peerId: 'peer' },
    });
    await expect(names('/community', 'home', { overview: { paid: false } })).resolves.toEqual([
      'overview',
    ]);
  });

  it('liest die Übersicht beim Wechsel innerhalb der Seite nicht erneut', async () => {
    await expect(
      names('/admin/community', 'feedback', { url: '/admin/community/tickets' }),
    ).resolves.toEqual(['feedback_list', 'feedback_counts']);
  });
});
