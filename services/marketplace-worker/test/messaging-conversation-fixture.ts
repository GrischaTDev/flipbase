import type { VintedConversationVersion } from '../src/vinted-account-import-contracts.ts';

/** Feste Messaging-Kennung zu einer kurzen Gesprächsnummer aus den Testdaten. */
export const messagingIdFor = (conversationId: number | string) =>
  `00000000-0000-4000-8000-${String(conversationId).padStart(12, '0')}`;

/** Beim letzten Abgleich zugeordnete Gespräche, deren Verlauf noch nicht gelesen wurde. */
export const knownConversations = (
  ids: readonly (number | string)[],
): VintedConversationVersion[] =>
  ids.map((id) => ({
    externalId: String(id),
    messagingId: messagingIdFor(id),
    sourceUpdatedAt: '',
    detailCheckedAt: null,
    text: null,
    occurredAt: null,
  }));

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : {};

/**
 * Übersetzt kurz notierte Testgespräche in Vinteds Messaging-Antworten: Postfachzeilen mit einer
 * Nummer erhalten ihre Messaging-Kennung, deren Verlauf liefert `conversation:<Nummer>`.
 */
export function messagingResponses(accountId: string, read: (path: string) => unknown) {
  return (path: string): unknown => {
    const direct = read(path);
    if (path.startsWith('https://api.vinted.de/messaging/main/inbox')) {
      const inbox = fields(direct);
      if (!Array.isArray(inbox['conversations'])) return direct;
      return {
        ...inbox,
        conversations: inbox['conversations'].map((row: unknown) => {
          const id = fields(row)['id'];
          return typeof id === 'number' ? { ...fields(row), id: messagingIdFor(id) } : row;
        }),
      };
    }
    const number = /\/messaging\/main\/conversations\/0{8}-0000-4000-8000-0*([1-9]\d*)$/.exec(
      path,
    )?.[1];
    if (direct !== undefined || !number) return direct;
    const response = read(`conversation:${number}`);
    const conversation = fields(fields(response)['conversation']);
    if (!Object.keys(conversation).length) return response;
    const transaction = fields(conversation['transaction']);
    const partner = conversation['opposite_user'];
    const id = messagingIdFor(number);
    return {
      id,
      core_id_deprecated: conversation['id'],
      is_unread_by_current_user: conversation['read_by_current_user'] === false,
      opposite_users: partner ? [{ data: partner }] : [],
      messages: Array.isArray(conversation['messages'])
        ? conversation['messages'].map((data: unknown) => ({ conversation_id: id, data }))
        : undefined,
      data: {
        transaction_id: transaction['id'],
        current_user_side:
          transaction['current_user_side'] ??
          transaction['user_side'] ??
          (transaction['seller_id'] === undefined
            ? undefined
            : String(transaction['seller_id']) === accountId
              ? 'seller'
              : 'buyer'),
        items: conversation['item'] ? [conversation['item']] : [],
      },
    };
  };
}
