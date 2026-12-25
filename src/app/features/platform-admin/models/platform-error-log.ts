import {
  listingCheckUnclearLabel,
  listingFieldLabels,
  listingSubmissionLabel,
  listingVerificationLabel,
} from '../../../core/config/listing-field-labels';
import { PLATFORM_ERROR_AREAS } from '../../../core/config/platform-error-areas';
import type { BadgeTone } from '../../../shared/components/badge/badge.component';

export {
  PLATFORM_ERROR_AREAS,
  platformErrorAreaBySlug,
  type PlatformErrorArea,
  type PlatformErrorAreaDefinition,
} from '../../../core/config/platform-error-areas';

export interface PlatformErrorEvent {
  readonly id: number;
  readonly occurredAt: string;
  readonly severity: 'error' | 'warning';
  readonly source: string;
  readonly code: string;
  readonly areaLabel: string;
  readonly areaSlug: string;
  readonly diagnosis: string;
  readonly resolution: string | null;
  readonly fields: readonly { label: string; value: string }[];

  readonly message: string | null;
  readonly accountLabel: string | null;
  readonly workspaceName: string | null;
  readonly userEmail: string | null;
  readonly referenceId: string | null;
  readonly eventIds?: readonly number[];
  readonly stage?: string | null;
  readonly detail: readonly { readonly label: string; readonly value: string }[];
}

const SOURCE_LABELS: Readonly<Record<string, string>> = {
  marketplace_operations: 'Kontoabruf',
  marketplace_browser_sessions: 'Browsersitzung',
  marketplace_sync_schedules: 'Automatik',
  marketplace_local_message_outbox: 'Nachricht',
  marketplace_favorite_message_events: 'Favoriten-Nachricht',
  marketplace_negotiation_jobs: 'Preisverhandlung',
  marketplace_listing_jobs: 'Inserat',
  kleinanzeigen_sync_runs: 'Abgleich',
  kleinanzeigen_publication_jobs: 'Veröffentlichung',
  web_push_deliveries: 'Zustellung',
  sniper_runtime_status: 'Suchzyklus',
  app: 'Flipbase',
};

const CODE_LABELS: Readonly<Record<string, string>> = {
  favorite_feed_timeout: 'Favoritenmeldungen haben das Zeitlimit überschritten',
  favorite_feed_failed: 'Favoritenmeldungen konnten nicht abgerufen werden',
  favorite_identity_rejected: 'Vinted hat die Kontoprüfung abgelehnt',
  favorite_wardrobe_rejected: 'Vinted hat den Abruf des Kleiderschranks abgelehnt',
  favorite_inbox_rejected: 'Vinted hat die Postfachprüfung vor dem Versand abgelehnt',
  favorite_create_rejected: 'Vinted hat das Anlegen des Gesprächs abgelehnt',
  favorite_conversation_rejected: 'Vinted hat den Abruf des angelegten Gesprächs abgelehnt',
  favorite_reply_rejected: 'Vinted hat das Senden der Favoritennachricht abgelehnt',
  reply_not_allowed: 'Vinted erlaubt in diesem Gespräch keine Antwort',
  conversation_unconfirmed: 'Angelegtes Vinted-Gespräch konnte nicht eindeutig bestätigt werden',
  visible_error: 'Fehlermeldung in Flipbase',
  exception: 'Unerwarteter Anwendungsfehler',
  vinted_message_queue_read_failed: 'Versandwarteschlange konnte nicht geladen werden',
  vinted_listing_statistics_read_failed: 'Änderungszahlen konnten nicht geladen werden',
  vinted_account_login_failed: 'Vinted-Kontoanmeldung fehlgeschlagen',
  provider_unconfirmed_active_evidence:
    'Aktive Veröffentlichung auf Vinted noch nicht nachgewiesen',
  provider_unconfirmed_saved_form_match: listingCheckUnclearLabel,
  provider_unconfirmed_saved_item_mismatch: listingCheckUnclearLabel,
  provider_unconfirmed_saved_item_check: listingCheckUnclearLabel,
  provider_unavailable: 'Die Verbindung zum Anbieter oder die Verarbeitung ist fehlgeschlagen',
  provider_unconfirmed_save_response: 'Vinted hat das Speichern nicht sofort bestätigt',
  publish_released_after_review: 'Nach eigener Prüfung nicht auf Vinted gefunden',
  source_partial: 'Kleiderschrank oder Postfach konnte nicht vollständig geprüft werden',
  reply_unconfirmed: 'Versand der Antwort ist unbestätigt',
  conversations: 'Gesprächsliste konnte nicht abgerufen werden',
  messages: 'Chatnachrichten konnten nicht abgerufen werden',
  publications: 'Inserate konnten nicht abgerufen werden',
  profile: 'Profil konnte nicht abgerufen werden',
  schema_changed: 'Kleinanzeigen liefert ein unerwartetes Format',
  page_timeout: 'Die Kleinanzeigen-Liste war nicht rechtzeitig lesbar',
  extension_unreachable: 'Die Erweiterung konnte den Kleinanzeigen-Tab nicht erreichen',
  account_changed: 'Im Browser ist ein anderes Konto angemeldet',
  invalid_template: 'Die Favoritenvorlage ergibt keinen gültigen Nachrichtentext',
  browser_context: 'Vinted-Abruf im Browser abgebrochen',
  read_failed: 'Vinted-Abruf konnte nicht abgeschlossen werden',
  inbox_read_failed: 'Vinted-Postfach konnte nicht vollständig gelesen werden',
  invalid_response: 'Die Antwort des Anbieters konnte nicht gelesen werden',
  provider_rejected: 'Der Anbieter hat die Aktion abgelehnt',
  challenge_required: 'Anbieter verlangt eine Sicherheitsprüfung',
  login_required: 'Anmeldung beim Anbieter erforderlich',
  access: 'Keine Berechtigung',
  access_revoked: 'Freigabe entzogen',
  browser: 'Browser nicht verfügbar',
  challenge: 'Sicherheitsprüfung von Vinted',
  cleanup: 'Browsersitzung noch nicht beendet',
  configuration_error: 'Push falsch eingerichtet',
  cycle_error: 'Suchzyklus fehlgeschlagen',
  listing_retention_failed: 'Artikelbereinigung fehlgeschlagen',
  expired: 'Zeit abgelaufen',
  forbidden: 'Zugriff verweigert',
  identity: 'Konto stimmt nicht überein',
  interrupted: 'Abgebrochen',
  needs_login: 'Anmeldung erforderlich',
  needs_user_action: 'Eingriff nötig',
  network: 'Netzwerkfehler',
  outcome_unknown: 'Ergebnis unklar',
  rate_limited: 'Zu viele Anfragen',
  retry: 'Wird wiederholt',
  retry_limit: 'Automatik nach Fehlversuchen angehalten',
  server: 'Anbieter nicht erreichbar',
  timeout: 'Zeitüberschreitung',
};

const DETAIL_LABELS: Readonly<Record<string, string>> = {
  category_id: 'Kategorie-Nr.',
  action: 'Aktion',
  attempts: 'Versuche',
  authorization_kind: 'Auslöser',
  cloud_phase: 'Phase',
  consecutive_failures: 'Fehler in Folge',
  device: 'Gerät',
  error_code: 'Fehlercode',
  event_name: 'Ereignis',
  execution_mode: 'Ausführung',
  kind: 'Art',
  offer_error_code: 'Angebotsfehler',
  page: 'Seite',
  retry_after: 'Nächster Versuch',
  stage: 'Schritt',
  state: 'Auftragsstatus',
  stop_reason: 'Stoppgrund',
};

const VALUE_LABELS: Readonly<Record<string, string>> = {
  scheduled_read: 'Automatik',
  manual_read: 'Manuell',
  notifications: 'Benachrichtigungen',
  unknown: 'Unbekannt',
  failed: 'Fehlgeschlagen',
  outcome_unknown: 'Ausgang unklar',
  needs_user_action: 'Eingriff nötig',
  publish: 'Veröffentlichen',
  vinted_draft: 'Entwurf bei Vinted',
  message: 'Nachricht',
  offer: 'Angebot',
  sync: 'Abgleich',
  values: 'Inseratangaben eintragen',
  brand_options: 'Markenliste lesen',
  category: 'Kategorie prüfen',
  metadata: 'Zusatzoptionen prüfen',
  active_evidence: 'Aktives Inserat prüfen',
  accept: 'Annehmen',
  manual: 'Manuell',
  cleanup: 'Sitzung abschließen',
  form_verify: 'Formular vor dem Absenden prüfen',
  save_response: 'Speicherbestätigung',
  cloud: 'Cloud',
  local: 'Erweiterung',
};

export function platformErrorSourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}

export function platformErrorCodeLabel(code: string): string {
  return CODE_LABELS[code] ?? code;
}

export function platformErrorSeverity(event: PlatformErrorEvent): {
  label: string;
  tone: BadgeTone;
} {
  if (event.resolution === 'Inzwischen bestätigt') return { label: 'Bestätigt', tone: 'success' };
  return event.severity === 'warning'
    ? { label: 'Hinweis', tone: 'info' }
    : { label: 'Fehler', tone: 'critical' };
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

const TIMESTAMP_FORMAT = new Intl.DateTimeFormat('de-DE', {
  dateStyle: 'medium',
  timeStyle: 'medium',
});

function detailValue(entry: string | number | boolean): string {
  const raw = String(entry);
  if (typeof entry === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(entry)) {
    const parsed = Date.parse(entry);
    if (Number.isFinite(parsed)) return TIMESTAMP_FORMAT.format(parsed);
  }
  if (listingVerificationLabel(raw)) return 'Formularprüfung';
  if (listingSubmissionLabel(raw)) {
    if (raw.startsWith('photo_')) return 'Fotoupload';
    if (
      raw.startsWith('save_check_') ||
      raw.startsWith('save_mismatch_') ||
      raw === 'save_item_mismatch'
    )
      return 'Direktabgleich';
    return 'Inserat speichern';
  }
  return VALUE_LABELS[raw] ?? raw;
}

function detailEntries(value: unknown): PlatformErrorEvent['detail'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.entries(value as Record<string, unknown>)
    .filter(([key]) => key !== 'current_state')
    .filter((pair): pair is [string, string | number | boolean] =>
      ['string', 'number', 'boolean'].includes(typeof pair[1]),
    )
    .map(([key, entry]) => ({ label: DETAIL_LABELS[key] ?? key, value: detailValue(entry) }));
}

function diagnose(code: string, detail: Record<string, unknown>) {
  const stage = text(detail['stage']);
  if (stage === 'form_verify')
    return 'Abgleich mit dem Vinted-Formular vor dem Absenden fehlgeschlagen';
  const diagnosis = stage && (listingVerificationLabel(stage) ?? listingSubmissionLabel(stage));
  if (diagnosis) return diagnosis;
  if (code === 'provider_unavailable' && stage) {
    if (stage === 'brand_match') return 'Die Markenauswahl stimmt nicht mit dem Auftrag überein';
    if (stage === 'authorization') return 'Die Freigabe des Auftrags konnte nicht bestätigt werden';
    const field = Object.keys(listingFieldLabels).find(
      (key) => stage === key || stage.startsWith(key + '_'),
    );
    if (field && stage === field + '_open_covered')
      return 'Ein anderes Element verdeckt das Feld „' + listingFieldLabels[field] + '“';
    if (field && stage === field + '_open_timeout')
      return 'Zeitüberschreitung beim Öffnen von „' + listingFieldLabels[field] + '“';
    if (field)
      return 'Vinted konnte „' + listingFieldLabels[field] + '“ nicht übernehmen oder prüfen';
  }
  if (code === 'network' && detail['retry_after'])
    return 'Automatischer Abruf nach Verbindungsfehler pausiert';
  if (code.startsWith('provider_unconfirmed_'))
    return CODE_LABELS[code] ?? 'Vinted-Aktion noch nicht bestätigt';
  return CODE_LABELS[code] ?? 'Unbekannter Fehler beim Ausführen der Aktion';
}

function fieldEntries(input: unknown): PlatformErrorEvent['fields'] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return [];
  return Object.entries(input).flatMap(([key, value]) => {
    const label = Object.hasOwn(listingFieldLabels, key) ? listingFieldLabels[key] : key;
    if (key === 'photos' && typeof value === 'number') return [{ label, value: String(value) }];
    if (typeof value !== 'boolean') return [];
    return [
      { label, value: key === 'ai_photo' ? (value ? 'Ja' : 'Nein') : value ? 'Belegt' : 'Leer' },
    ];
  });
}

/** Die neueste Meldung je Inseratauftrag und Schritt behalten. Der Seiten-Cursor bleibt unverändert. */
export function groupListingErrors(
  events: readonly PlatformErrorEvent[],
  expanded?: number | null,
): PlatformErrorEvent[] {
  const grouped = new Map<string, { event: PlatformErrorEvent; ids: number[] }>();
  for (const event of events) {
    const key =
      event.source === 'marketplace_listing_jobs' && event.referenceId
        ? JSON.stringify([
            event.referenceId,
            event.code,
            event.stage,
            event.severity,
            event.resolution,
          ])
        : String(event.id);
    const group = grouped.get(key);
    if (!group) grouped.set(key, { event, ids: [event.id] });
    else {
      group.ids.push(event.id);
      if (event.id === expanded) group.event = event;
    }
  }
  return [...grouped.values()].map(({ event, ids }) =>
    ids.length === 1
      ? event
      : { ...event, eventIds: ids, diagnosis: event.diagnosis + ' (' + ids.length + '×)' },
  );
}

/** Übersetzt die Antwort von platform_error_events_list; unbrauchbare Zeilen entfallen. */
export function parsePlatformErrorEvents(value: unknown): PlatformErrorEvent[] {
  if (!Array.isArray(value)) throw new Error('Das Fehlerprotokoll ist ungültig.');
  return value.flatMap((row): PlatformErrorEvent[] => {
    if (!row || typeof row !== 'object') return [];
    const item = row as Record<string, unknown>;
    const occurredAt = text(item['occurredAt']);
    const code = text(item['code']);
    if (typeof item['id'] !== 'number' || !occurredAt || !code) return [];
    const area = PLATFORM_ERROR_AREAS.find((entry) => entry.area === item['area']);
    const detail = (item['detail'] ?? {}) as Record<string, unknown>;
    return [
      {
        areaLabel: area?.label ?? 'System',
        areaSlug: area?.slug ?? 'errors',
        diagnosis: diagnose(code, detail),
        fields: fieldEntries(detail['fields']),
        resolution:
          detail['current_state'] === 'confirmed'
            ? 'Inzwischen bestätigt'
            : detail['current_state'] === 'cancelled'
              ? 'Auftrag beendet'
              : null,
        id: item['id'],
        occurredAt,
        severity: item['severity'] === 'warning' ? 'warning' : 'error',
        source: text(item['source']) ?? 'unknown',
        code,
        message: text(item['message']),
        accountLabel: text(item['accountLabel']),
        workspaceName: text(item['workspaceName']),
        userEmail: text(item['userEmail']),
        referenceId: text(item['referenceId']),
        stage: text(detail['stage']),
        detail: detailEntries(item['detail']),
      },
    ];
  });
}
