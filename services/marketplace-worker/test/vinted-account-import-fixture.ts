import type { Page } from 'playwright';
import { messagingIdFor, messagingResponses } from './messaging-conversation-fixture.ts';
import { readVintedAccountImport as readAccountImport } from '../src/vinted-account-import.ts';
import type {
  VintedAccountImport,
  VintedConversationVersion,
} from '../src/vinted-account-import-contracts.ts';

// Bereits abgeglichene Gespräche sind im Bestand immer mit ihrer Messaging-Kennung gespeichert.
export const readVintedAccountImport: typeof readAccountImport = (
  page,
  authorize,
  onStage,
  previousConversations = [],
  ...rest
) =>
  readAccountImport(
    page,
    authorize,
    onStage,
    previousConversations.map((version) => ({
      messagingId: messagingIdFor(version.externalId),
      ...version,
    })),
    ...rest,
  );

export function importPage(overrides: (path: string) => unknown): Page {
  const respond = messagingResponses('123', overrides);
  return {
    url: () => 'https://www.vinted.de/',
    evaluate: async (_script: unknown, path: string) =>
      respond(path) ??
      (path.includes('/users/current')
        ? { user: { id: 123, login: 'testkonto' } }
        : { items: [], conversations: [], user_feedbacks: [], pagination: { total_pages: 1 } }),
  } as unknown as Page;
}

export function cachedConversationVersions(
  snapshot: VintedAccountImport,
): VintedConversationVersion[] {
  return snapshot.entries
    .filter((entry) => entry.kind === 'conversation')
    .map((entry) => ({
      ...entry.body,
      externalId: entry.externalId,
    })) as unknown as VintedConversationVersion[];
}

export const saleTransaction = {
  id: 71,
  seller_id: 123,
  debit_processed_at: '2026-11-17T19:18:00.000Z',
  status_title: 'Zahlung abgeschlossen!',
  status_updated_at: '2026-11-17T19:18:00.000Z',
  offer: { price: { amount: '40.00', currency_code: 'EUR' } },
  order: { id: 72, item_ids: [81] },
  shipment: { id: 73 },
  available_actions: ['order_shipping_label'],
};

export function saleConversation(id: number) {
  return {
    id,
    item_id: 81,
    opposite_user: { id: 91 },
    transaction: {
      id: 71,
      current_user_side: 'seller',
    },
    messages: [
      {
        id: 101,
        entity_type: 'action_message',
        event_group: 'sale',
        event_type: 'success_preparing_shipment',
        created_at_ts: '2026-11-17T19:18:00.000Z',
        entity: { title: 'Verkauft (vor dem 24 Nov. 20:18 verschicken)' },
      },
    ],
  };
}
