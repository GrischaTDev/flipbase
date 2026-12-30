import { MarketplaceResponseError } from '../../../shared/models/marketplace-response';
import {
  AUTOMATIC_MESSAGE_TRIGGERS,
  isAutomaticMessagesConfig,
  type AutomaticMessageTrigger,
  type VintedAutomaticMessagesConfig,
} from '../../../../../../../supabase/functions/_shared/automatic-messages-config';

export {
  AUTOMATIC_MESSAGE_ABSENCE_MODES,
  AUTOMATIC_MESSAGE_TRIGGERS,
  MAX_AUTOMATIC_MESSAGE_DELAY_SECONDS,
  createDefaultAutomaticMessagesConfig,
  hasEnabledAutomaticMessageTrigger,
  isAutomaticMessageLocalDateTime,
  isAutomaticMessagesConfig,
} from '../../../../../../../supabase/functions/_shared/automatic-messages-config';

export type {
  AutomaticMessageAbsenceConfig,
  AutomaticMessageAbsenceMode,
  AutomaticMessageStep,
  AutomaticMessageTimeRule,
  AutomaticMessageTrigger,
  AutomaticMessageTriggerConfig,
  VintedAutomaticMessagesConfig,
} from '../../../../../../../supabase/functions/_shared/automatic-messages-config';

export const automaticMessageStateLabels = {
  queued: 'Wartet',
  claimed: 'Wartet',
  sending: 'Wartet',
  sent: 'Gesendet',
  failed: 'Fehler',
  outcome_unknown: 'Unklar',
  skipped: 'Ausgelassen',
  cancelled: 'Abgebrochen',
} as const;

export type AutomaticMessageState = keyof typeof automaticMessageStateLabels;

export const automaticMessageTriggerLabels: Readonly<Record<AutomaticMessageTrigger, string>> = {
  sold: 'Artikel verkauft',
  shipment_sent: 'Paket verschickt',
  order_completed: 'Bestellung abgeschlossen',
  feedback_received: 'Bewertung erhalten',
};

export const automaticMessageTriggerDescriptions: Readonly<
  Record<AutomaticMessageTrigger, string>
> = {
  sold: 'Wenn ein Artikel bei Vinted verkauft wurde.',
  shipment_sent: 'Sobald Vinted den Versand im Chat bestätigt.',
  order_completed: 'Sobald die Bestellung abgeschlossen ist.',
  feedback_received: 'Wenn eine neue Bewertung im Chat eingeht.',
};

export const automaticMessageAbsenceModeLabels = {
  message: 'Abwesenheitstext senden',
  delay: 'Nach Abwesenheit senden',
  pause: 'Während Abwesenheit pausieren',
} as const;

export const automaticMessageStoppedReasons: Readonly<Record<string, string>> = {
  manual_takeover: 'Manuell im Chat geantwortet.',
  order_cancelled: 'Die Bestellung wurde storniert oder abgebrochen.',
  absence_paused: 'Während aktiver Abwesenheit pausiert.',
  settings_changed: 'Die Nachrichteneinstellungen wurden geändert.',
  predecessor_not_sent: 'Die vorherige Nachricht wurde nicht gesendet.',
  authorization_expired: 'Die Kontofreigabe war nicht mehr gültig.',
  missing_event_price: 'Für diese Nachricht fehlte ein bestätigter Preis.',
  expired: 'Die geplante Nachricht war zu alt und wurde nicht mehr gesendet.',
};

export interface AutomaticMessageHistory {
  readonly id: string;
  readonly triggerEvent: AutomaticMessageTrigger;
  readonly accountName: string;
  readonly itemTitle: string | null;
  readonly text: string | null;
  readonly state: AutomaticMessageState;
  readonly errorCode: string | null;
  readonly createdAt: string;
  readonly dueAt: string | null;
}

export interface AutomaticMessageSettings {
  readonly workspaceId: string;
  readonly enabled: boolean;
  readonly active: boolean;
  readonly version: number;
  readonly config: VintedAutomaticMessagesConfig;
  readonly events: readonly AutomaticMessageHistory[];
}

function record(candidate: unknown): Record<string, unknown> {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate))
    throw new MarketplaceResponseError();
  return candidate as Record<string, unknown>;
}

function isValidIsoTimestamp(candidate: unknown): candidate is string {
  return typeof candidate === 'string' && Number.isFinite(Date.parse(candidate));
}

export function parseAutomaticMessageSettings(
  candidate: unknown,
  workspaceId: string,
): AutomaticMessageSettings {
  const settings = record(candidate);
  if (
    settings['ok'] !== true ||
    settings['workspaceId'] !== workspaceId ||
    typeof settings['enabled'] !== 'boolean' ||
    typeof settings['active'] !== 'boolean' ||
    typeof settings['version'] !== 'number' ||
    !Number.isSafeInteger(settings['version']) ||
    settings['version'] < 0 ||
    !isAutomaticMessagesConfig(settings['config']) ||
    !Array.isArray(settings['events']) ||
    settings['events'].length > 50
  )
    throw new MarketplaceResponseError();

  const events = settings['events'].map((raw): AutomaticMessageHistory => {
    const event = record(raw);
    const triggerEvent = event['triggerEvent'];
    const state = event['state'];
    if (
      typeof event['id'] !== 'string' ||
      typeof triggerEvent !== 'string' ||
      !AUTOMATIC_MESSAGE_TRIGGERS.includes(triggerEvent as AutomaticMessageTrigger) ||
      typeof event['accountName'] !== 'string' ||
      (event['itemTitle'] !== null && typeof event['itemTitle'] !== 'string') ||
      (event['text'] !== null && typeof event['text'] !== 'string') ||
      typeof state !== 'string' ||
      !Object.hasOwn(automaticMessageStateLabels, state) ||
      (event['errorCode'] !== null && typeof event['errorCode'] !== 'string') ||
      !isValidIsoTimestamp(event['createdAt']) ||
      (event['dueAt'] !== null && !isValidIsoTimestamp(event['dueAt']))
    )
      throw new MarketplaceResponseError();

    return {
      id: event['id'],
      triggerEvent: triggerEvent as AutomaticMessageTrigger,
      accountName: event['accountName'],
      itemTitle: event['itemTitle'],
      text: event['text'],
      state: state as AutomaticMessageState,
      errorCode: event['errorCode'],
      createdAt: event['createdAt'],
      dueAt: event['dueAt'],
    };
  });

  return {
    workspaceId,
    enabled: settings['enabled'],
    active: settings['active'],
    version: settings['version'],
    config: settings['config'],
    events,
  };
}
