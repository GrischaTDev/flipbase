import { untracked, type Injector } from '@angular/core';
import { Router } from '@angular/router';
import type { PreparePage } from '../../layout/page-preload.service';
import {
  PreparedReadService,
  whileOperatorConfirmed,
  whileOperatorUnchanged,
} from '../../core/services/prepared-read.service';
import { openingQueryParams } from '../../core/utils/opening-query-params';
import { CommunityApiService, type CommunityOverview } from './community-api.service';
import type { CommunityPage, SupportTicket } from './community-contracts';
import {
  FEEDBACK_DESK_START_FILTER,
  FEEDBACK_START_FILTER,
  TICKET_START_FILTER,
  communityReadKey,
  compactTicketsViewport,
} from './community-page-reads';
import { SUPPORT_FAQ_KEY, SupportFaqService } from './faq/support-faq.service';

const AREAS = ['tickets', 'reports', 'feedback', 'chat'];

type Read = <T>(action: string, payload: object) => Promise<T>;

/**
 * Liest nur, was der Server ohne Vermerk herausgibt. Einzelne Beiträge und Meldungen gelten mit dem
 * Lesen als gesehen; sie lädt deshalb erst die geöffnete Seite.
 */
export function preloadCommunity(base: string): PreparePage {
  const admin = /^\/(admin|team)\//.test(base);
  return async (injector, { params, isCurrent }) => {
    const requested = params['area'];
    const api = injector.get(CommunityApiService);
    const prepared = injector.get(PreparedReadService);
    // Teamkonten dürfen ihre Bereiche auch ohne Betreiberrecht öffnen.
    const usable =
      base === '/admin/community'
        ? whileOperatorConfirmed(injector, isCurrent)
        : whileOperatorUnchanged(injector, isCurrent);
    const read: Read = (action, payload) =>
      prepared.prepare(
        communityReadKey(action, payload),
        () => api.request(action, payload),
        usable,
      );

    if (base === '/community' && requested === 'tickets') {
      await Promise.allSettled([
        prepareTickets(injector, read, false),
        prepared.prepare(SUPPORT_FAQ_KEY, () => injector.get(SupportFaqService).list(), usable),
      ]);
      return;
    }
    // Innerhalb der Seite bleibt die Übersicht stehen; nur der Bereich wechselt.
    const overview = showsOverview(injector, base)
      ? null
      : read<CommunityOverview>('overview', { admin });
    const content = async () => {
      const area = AREAS.includes(requested) ? requested : startArea(base, await overview);
      if (area === 'tickets') return prepareTickets(injector, read, admin);
      if (area === 'reports') return admin && read('chat_reports', { status: '', query: '' });
      if (area === 'feedback')
        return admin
          ? Promise.allSettled([
              read('feedback_list', { admin, ...FEEDBACK_DESK_START_FILTER, offset: 0 }),
              read('feedback_counts', { admin }),
            ])
          : read('feedback_list', { admin, ...FEEDBACK_START_FILTER, offset: 0 });
      if (area !== 'chat') return undefined;
      const known = await overview;
      if (known ? known.paid && known.profile : untracked(api.profile))
        return prepareChat(injector, read, admin);
      return undefined;
    };
    await Promise.allSettled([overview, content()]);
  };
}

/** Diesen Bereich zeigt die Seite, wenn die Adresse keinen bestimmten nennt. */
function startArea(base: string, overview: CommunityOverview | null): string | undefined {
  if (base === '/community') return 'chat';
  if (base === '/support') return overview?.paid ? 'chat' : 'tickets';
  const permissions = overview?.permissions ?? [];
  if (permissions.includes('tickets')) return 'tickets';
  if (permissions.includes('moderate') || permissions.includes('private_reports')) return 'reports';
  return permissions.includes('feedback') ? 'feedback' : undefined;
}

function showsOverview(injector: Injector, base: string): boolean {
  const current = injector.get(Router).url.split(/[?#]/)[0];
  return current.startsWith(base + '/') && current !== '/community/tickets';
}

async function prepareTickets(injector: Injector, read: Read, admin: boolean): Promise<void> {
  const target = Number(openingQueryParams(injector).get('target'));
  const selected = Number.isSafeInteger(target) && target > 0 ? target : null;
  const list = read<CommunityPage<SupportTicket>>('ticket_list', {
    admin,
    ...TICKET_START_FILTER,
    offset: 0,
  });
  const ticket = async () => {
    const first = admin && !compactTicketsViewport()?.matches;
    const id = selected ?? (first ? (await list).items[0]?.id : undefined);
    if (id) await read('ticket_get', { admin, id });
  };
  await Promise.allSettled([list, ticket()]);
}

function prepareChat(injector: Injector, read: Read, admin: boolean): Promise<unknown> {
  const params = openingQueryParams(injector);
  const target = params.get('target') ?? '';
  const direct = params.get('direct') === '1';
  const messageId = Number(params.get('message'));
  const peerId = direct && !admin && target ? target : null;
  const aroundId = peerId ? messageId : !direct && /^\d+$/.test(target) ? Number(target) : 0;
  return read('chat_read', {
    ...(Number.isSafeInteger(aroundId) && aroundId > 0 ? { aroundId } : {}),
    ...(peerId ? { peerId } : {}),
  });
}
