import type { BadgeTone } from '../../../shared/components/badge/badge.component';

export type ProviderPlatform = 'vinted' | 'kleinanzeigen' | 'ebay';
export type InterfaceMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';
export type InterfaceHealthStatus = 'ok' | 'warn' | 'error';
export type InterfaceLifecycle = 'active' | 'deprecated_field' | 'migration_expected' | 'retired';

export interface InterfaceProbeHistoryEntry {
  readonly checkedAt: string;
  readonly status: InterfaceHealthStatus;
  readonly httpStatus: number | null;
  readonly latencyMs: number;
  readonly note: string;
}

export interface ProviderInterfaceEntry {
  readonly id: string;
  readonly platform: ProviderPlatform;
  readonly name: string;
  readonly area: string;
  readonly method: InterfaceMethod;
  readonly path: string;
  readonly channels: readonly string[];
  readonly lifecycle: InterfaceLifecycle;
  readonly status: InterfaceHealthStatus;
  readonly statusLabel: string;
  readonly lastHttpSummary: string;
  readonly latencyMs: number | null;
  readonly latencyHistory: readonly number[];
  readonly lastCheckedAt: string | null;
  readonly writeGuarded: boolean;
  readonly riskNote: string;
  readonly headers: readonly string[];
  readonly expectedFields: readonly string[];
  readonly codeRefs: readonly string[];
  readonly liveSteps: readonly string[];
  readonly history: readonly InterfaceProbeHistoryEntry[];
}

export interface InterfaceProbeResult {
  readonly id: string;
  readonly status: InterfaceHealthStatus;
  readonly httpStatus: number | null;
  readonly latencyMs: number;
  readonly checkedAt: string;
  readonly summary: string;
  readonly steps: readonly string[];
}

export interface InterfaceProbeResponse {
  readonly checkedAt: string;
  readonly results: readonly InterfaceProbeResult[];
}

export interface BundleScanResult {
  readonly checkedAt: string;
  readonly status: 'ok' | 'blocked' | 'unavailable';
  readonly scannedScripts: number;
  readonly knownPathsFound: readonly string[];
  readonly unknownPaths: readonly string[];
  readonly note: string;
}

export interface InterfaceSummary {
  readonly total: number;
  readonly ok: number;
  readonly warn: number;
  readonly error: number;
  readonly okPercent: number;
  readonly averageLatencyMs: number | null;
  readonly primaryErrorPath: string | null;
}

export const PROVIDER_PLATFORM_LABELS: Readonly<Record<ProviderPlatform, string>> = {
  vinted: 'Vinted',
  kleinanzeigen: 'Kleinanzeigen',
  ebay: 'eBay',
};

export const VINTED_INTERFACE_AREAS = [
  'Favoriten',
  'Postfach & Chat',
  'Angebote & Verkäufe',
  'Inserate & Katalog',
  'Konto & Guthaben',
] as const;

export const PROVIDER_INTERFACES: readonly ProviderInterfaceEntry[] = [
  {
    id: 'vinted-favorite-inquiries',
    platform: 'vinted',
    name: 'Favoriten-Gespräch anlegen',
    area: 'Favoriten',
    method: 'POST',
    path: 'https://api.vinted.de/messaging/main/inquiries',
    channels: ['Cloud-Worker', 'Erweiterung'],
    lifecycle: 'active',
    status: 'ok',
    statusLabel: 'Aktiv',
    lastHttpSummary: 'CORS-Preflight 200 · Noch nicht live im Admin geprüft',
    latencyMs: null,
    latencyHistory: [],
    lastCheckedAt: null,
    writeGuarded: true,
    riskNote:
      'Aktueller Vinted-Ablauf für Favoriten. Nachfolgeabruf ordnet die UUID vorerst noch über core_id_deprecated zu.',
    headers: ['Content-Type: application/json', 'X-CSRF-Token', 'credentials: include'],
    expectedFields: ['conversation_id', 'transaction_id', 'read_after_write_token'],
    codeRefs: [
      'vinted-browser-favorites.ts',
      'vinted-local-favorites.js',
      'vinted-local-content.js',
    ],
    liveSteps: [],
    history: [],
  },
  {
    id: 'vinted-favorite-replies',
    platform: 'vinted',
    name: 'Favoriten-Antwort senden',
    area: 'Favoriten',
    method: 'POST',
    path: 'https://api.vinted.de/messaging/main/conversations/{uuid}/replies',
    channels: ['Cloud-Worker', 'Erweiterung'],
    lifecycle: 'active',
    status: 'ok',
    statusLabel: 'Aktiv',
    lastHttpSummary: 'CORS-Preflight · Read-After-Write-Token aktiv',
    latencyMs: null,
    latencyHistory: [],
    lastCheckedAt: null,
    writeGuarded: true,
    riskNote:
      'Bestätigt den Versand direkt über data.id + conversation_id (reply_plain) mit Lese-Fallback bei fehlender data.id.',
    headers: ['Content-Type: application/json', 'X-CSRF-Token', 'credentials: include'],
    expectedFields: [
      'id',
      'conversation_id',
      'sender_id',
      'message_type',
      'data.id',
      'data.content',
    ],
    codeRefs: ['vinted-browser-favorites.ts', 'vinted-local-favorites.js'],
    liveSteps: [],
    history: [],
  },
  {
    id: 'vinted-messaging-inbox',
    platform: 'vinted',
    name: 'Postfach abrufen (Cursor)',
    area: 'Postfach & Chat',
    method: 'GET',
    path: 'https://api.vinted.de/messaging/main/inbox',
    channels: ['Cloud-Worker', 'Erweiterung'],
    lifecycle: 'active',
    status: 'ok',
    statusLabel: 'Stabil',
    lastHttpSummary: 'Cursor-Postfach aktiv',
    latencyMs: null,
    latencyHistory: [],
    lastCheckedAt: null,
    writeGuarded: false,
    riskNote: 'Nachfolger von /api/v2/inbox. Liefert auch partnerlose Vinted-Systemverläufe.',
    headers: ['Accept: application/json', 'credentials: include'],
    expectedFields: ['conversations[].id', 'pagination.has_next', 'pagination.next_cursor'],
    codeRefs: [
      'vinted-inbox-events.ts',
      'vinted-local-inbox-events.js',
      'vinted-account-import.ts',
    ],
    liveSteps: [],
    history: [],
  },
  {
    id: 'vinted-messaging-conversation-detail',
    platform: 'vinted',
    name: 'Gesprächsdetail (UUID)',
    area: 'Postfach & Chat',
    method: 'GET',
    path: 'https://api.vinted.de/messaging/main/conversations/{uuid}',
    channels: ['Cloud-Worker', 'Erweiterung'],
    lifecycle: 'deprecated_field',
    status: 'warn',
    statusLabel: 'Feld veraltet',
    lastHttpSummary: 'Nutzt core_id_deprecated für Bestandszuordnung',
    latencyMs: null,
    latencyHistory: [],
    lastCheckedAt: null,
    writeGuarded: false,
    riskNote:
      'Abhängig von core_id_deprecated für numerische Flipbase-IDs. Wenn Vinted dieses Feld entfernt, muss Flipbase UUIDs direkt speichern.',
    headers: ['Accept: application/json', 'Read-After-Write-Token'],
    expectedFields: ['id', 'core_id_deprecated', 'allow_reply', 'messages[].data.entity.id'],
    codeRefs: [
      'vinted-inbox-events.ts',
      'vinted-browser-favorites.ts',
      'vinted-local-favorites.js',
    ],
    liveSteps: [],
    history: [],
  },
  {
    id: 'vinted-v2-conversation-detail',
    platform: 'vinted',
    name: 'Gesprächsdetail (v2)',
    area: 'Postfach & Chat',
    method: 'GET',
    path: 'https://www.vinted.de/api/v2/conversations/{id}',
    channels: ['Cloud-Worker', 'Erweiterung'],
    lifecycle: 'migration_expected',
    status: 'warn',
    statusLabel: 'Umzug erwartet',
    lastHttpSummary: 'Alt-API unter Beobachtung',
    latencyMs: null,
    latencyHistory: [],
    lastCheckedAt: null,
    writeGuarded: false,
    riskNote:
      'Wird noch für Folgeangebote, Chat-Antworten und Versandscheine genutzt; Umzug auf messaging/main absehbar.',
    headers: ['Accept: application/json', 'credentials: include'],
    expectedFields: ['conversation.id', 'conversation.transaction.id', 'conversation.messages'],
    codeRefs: [
      'vinted-browser-favorites.ts',
      'vinted-browser-messages.ts',
      'vinted-browser-shipping-label.ts',
    ],
    liveSteps: [],
    history: [],
  },
  {
    id: 'vinted-v2-conversation-replies',
    platform: 'vinted',
    name: 'Normale Chat-Antwort (v2)',
    area: 'Postfach & Chat',
    method: 'POST',
    path: 'https://www.vinted.de/api/v2/conversations/{id}/replies',
    channels: ['Cloud-Worker', 'Erweiterung'],
    lifecycle: 'migration_expected',
    status: 'warn',
    statusLabel: 'Umzug erwartet',
    lastHttpSummary: 'Alt-API unter Beobachtung',
    latencyMs: null,
    latencyHistory: [],
    lastCheckedAt: null,
    writeGuarded: true,
    riskNote:
      'Manuelle Chat-Antworten nutzen noch /api/v2. Migrationsziel messaging/main/conversations/{uuid}/replies ist bekannt.',
    headers: ['Content-Type: application/json', 'X-CSRF-Token'],
    expectedFields: ['code', 'data.entity.id'],
    codeRefs: ['vinted-browser-messages.ts', 'vinted-local-messages.js'],
    liveSteps: [],
    history: [],
  },
  {
    id: 'vinted-favorite-notifications',
    platform: 'vinted',
    name: 'Favoriten-Benachrichtigungen',
    area: 'Favoriten',
    method: 'GET',
    path: 'https://www.vinted.de/web/api/notifications/notifications?mark_as_read=false',
    channels: ['Cloud-Worker', 'Erweiterung'],
    lifecycle: 'active',
    status: 'ok',
    statusLabel: 'Stabil',
    lastHttpSummary: 'Liest entry_type 20 ohne Markierung als gelesen',
    latencyMs: null,
    latencyHistory: [],
    lastCheckedAt: null,
    writeGuarded: false,
    riskNote: 'Erkennt neue Favoriten ohne Benachrichtigungen als gelesen zu markieren.',
    headers: ['Accept: application/json'],
    expectedFields: [
      'notifications[].entry_type',
      'notifications[].subject_id',
      'notifications[].link',
    ],
    codeRefs: ['vinted-browser-favorites.ts', 'vinted-local-favorites.js'],
    liveSteps: [],
    history: [],
  },
  {
    id: 'vinted-transaction-offers',
    platform: 'vinted',
    name: 'Preisangebot senden',
    area: 'Angebote & Verkäufe',
    method: 'POST',
    path: 'https://www.vinted.de/api/v2/transactions/{id}/offers',
    channels: ['Cloud-Worker', 'Erweiterung'],
    lifecycle: 'active',
    status: 'ok',
    statusLabel: 'Stabil',
    lastHttpSummary: 'Für Favoriten-Rabatte & Verhandlung aktiv',
    latencyMs: null,
    latencyHistory: [],
    lastCheckedAt: null,
    writeGuarded: true,
    riskNote: 'Benötigt gültige transaction_id aus dem angelegten Gespräch.',
    headers: ['Content-Type: application/json', 'X-CSRF-Token'],
    expectedFields: ['offer.id', 'code'],
    codeRefs: [
      'vinted-browser-favorites.ts',
      'vinted-local-favorites.js',
      'vinted-negotiation-runtime.js',
    ],
    liveSteps: [],
    history: [],
  },
  {
    id: 'vinted-transaction-detail',
    platform: 'vinted',
    name: 'Transaktionsdetails',
    area: 'Angebote & Verkäufe',
    method: 'GET',
    path: 'https://www.vinted.de/api/v2/transactions/{id}',
    channels: ['Cloud-Worker', 'Erweiterung'],
    lifecycle: 'active',
    status: 'ok',
    statusLabel: 'Stabil',
    lastHttpSummary: 'Verkaufs- & Versandstatus',
    latencyMs: null,
    latencyHistory: [],
    lastCheckedAt: null,
    writeGuarded: false,
    riskNote: 'Liest Verkaufsstatus und Versanddaten abgeschlossener Bestellungen.',
    headers: ['Accept: application/json'],
    expectedFields: ['transaction.id', 'transaction.status', 'transaction.shipment'],
    codeRefs: ['vinted-account-import.ts', 'vinted-sold-listing-source.ts'],
    liveSteps: [],
    history: [],
  },
  {
    id: 'vinted-wardrobe-items',
    platform: 'vinted',
    name: 'Kleiderschrank / Inserate',
    area: 'Inserate & Katalog',
    method: 'GET',
    path: 'https://www.vinted.de/api/v2/wardrobe/{userId}/items',
    channels: ['Cloud-Worker', 'Erweiterung'],
    lifecycle: 'active',
    status: 'ok',
    statusLabel: 'Stabil',
    lastHttpSummary: 'Aktive Artikel & Preise',
    latencyMs: null,
    latencyHistory: [],
    lastCheckedAt: null,
    writeGuarded: false,
    riskNote: 'Prüft Artikelstatus, Reservierung und EUR-Preis vor Favoritenaktionen.',
    headers: ['Accept: application/json'],
    expectedFields: ['items[].id', 'items[].is_closed', 'items[].is_reserved', 'items[].price'],
    codeRefs: ['vinted-account-import.ts', 'vinted-browser-favorites.ts'],
    liveSteps: [],
    history: [],
  },
  {
    id: 'vinted-shipping-package-suggestion',
    platform: 'vinted',
    name: 'Paketgrößen & Versandvorschlag',
    area: 'Inserate & Katalog',
    method: 'POST',
    path: 'https://api.vinted.de/shipping-estimation/external/package_sizes/suggestion',
    channels: ['Cloud-Worker'],
    lifecycle: 'active',
    status: 'ok',
    statusLabel: 'Stabil',
    lastHttpSummary: 'CORS-Preflight · Locale de-DE',
    latencyMs: null,
    latencyHistory: [],
    lastCheckedAt: null,
    writeGuarded: false,
    riskNote: 'Liefert deutsche Paketgrößen nur mit Header Locale: de-DE.',
    headers: ['Content-Type: application/json', 'X-CSRF-Token', 'Locale: de-DE'],
    expectedFields: ['package_size_id'],
    codeRefs: ['vinted-browser-listing-catalog.ts'],
    liveSteps: [],
    history: [],
  },
  {
    id: 'vinted-users-current',
    platform: 'vinted',
    name: 'Konto-Identität & Sperrstatus',
    area: 'Konto & Guthaben',
    method: 'GET',
    path: 'https://www.vinted.de/api/v2/users/current',
    channels: ['Cloud-Worker', 'Erweiterung'],
    lifecycle: 'active',
    status: 'ok',
    statusLabel: 'Stabil',
    lastHttpSummary: 'Identitäts- & Sperrprüfung',
    latencyMs: null,
    latencyHistory: [],
    lastCheckedAt: null,
    writeGuarded: false,
    riskNote: 'Prüft aktive Konto-ID und is_account_banned vor jedem Lese- und Schreibschritt.',
    headers: ['Accept: application/json'],
    expectedFields: ['user.id', 'user.is_account_banned'],
    codeRefs: [
      'vinted-account-import.ts',
      'vinted-browser-favorites.ts',
      'vinted-browser-messages.ts',
    ],
    liveSteps: [],
    history: [],
  },
  {
    id: 'vinted-wallet-balance',
    platform: 'vinted',
    name: 'Vinted-Geldbeutel & Guthaben',
    area: 'Konto & Guthaben',
    method: 'GET',
    path: 'https://www.vinted.de/api/v2/wallet/invoices/current',
    channels: ['Cloud-Worker'],
    lifecycle: 'active',
    status: 'ok',
    statusLabel: 'Stabil',
    lastHttpSummary: 'Guthaben & Bankkontohinweis',
    latencyMs: null,
    latencyHistory: [],
    lastCheckedAt: null,
    writeGuarded: false,
    riskNote: 'Rein lesend für Kontokarte im Team.',
    headers: ['Accept: application/json'],
    expectedFields: ['balance.amount', 'pending_balance.amount', 'has_bank_account'],
    codeRefs: ['vinted-wallet-balance.ts', 'vinted-account-import.ts'],
    liveSteps: [],
    history: [],
  },
  {
    id: 'vinted-legacy-conversations-create',
    platform: 'vinted',
    name: 'Gespräch anlegen (Alt-Pfad)',
    area: 'Favoriten',
    method: 'POST',
    path: 'https://www.vinted.de/api/v2/conversations',
    channels: ['Abgelöst'],
    lifecycle: 'retired',
    status: 'error',
    statusLabel: '404 · Abgelöst',
    lastHttpSummary: 'Abgeschaltet für Favoriten · ersetzt durch messaging/main/inquiries',
    latencyMs: null,
    latencyHistory: [],
    lastCheckedAt: null,
    writeGuarded: true,
    riskNote:
      'Am 15.12. für Favoritennachrichten abgeschaltet (Auslöser für favorite_create_rejected). Durch messaging/main/inquiries ersetzt.',
    headers: ['Content-Type: application/json', 'X-CSRF-Token'],
    expectedFields: ['conversation.id (abgelöst)'],
    codeRefs: ['Ersetzt in juna/vinted-favorite-inquiries'],
    liveSteps: [],
    history: [],
  },
];

export function methodBadgeTone(method: InterfaceMethod): BadgeTone {
  switch (method) {
    case 'GET':
      return 'neutral';
    case 'POST':
    case 'PUT':
      return 'brand';
    case 'DELETE':
      return 'critical';
  }
}

export function statusBadgePresentation(
  status: InterfaceHealthStatus,
  lifecycle: InterfaceLifecycle,
): { readonly tone: BadgeTone; readonly label: string } {
  if (status === 'error') {
    return { tone: 'critical', label: lifecycle === 'retired' ? '404 · Abgelöst' : 'Gestört' };
  }
  if (status === 'warn') {
    if (lifecycle === 'deprecated_field') return { tone: 'caution', label: 'Feld veraltet' };
    if (lifecycle === 'migration_expected') return { tone: 'caution', label: 'Umzug erwartet' };
    return { tone: 'caution', label: 'Prüfen' };
  }
  return { tone: 'success', label: 'Stabil' };
}

export function summarizeInterfaces(entries: readonly ProviderInterfaceEntry[]): InterfaceSummary {
  const total = entries.length;
  const ok = entries.filter((entry) => entry.status === 'ok').length;
  const warn = entries.filter((entry) => entry.status === 'warn').length;
  const error = entries.filter((entry) => entry.status === 'error').length;
  const measured = entries.filter(
    (entry): entry is ProviderInterfaceEntry & { latencyMs: number } => entry.latencyMs !== null,
  );
  const averageLatencyMs = measured.length
    ? Math.round(measured.reduce((sum, entry) => sum + entry.latencyMs, 0) / measured.length)
    : null;
  const firstError = entries.find((entry) => entry.status === 'error');
  return {
    total,
    ok,
    warn,
    error,
    okPercent: total > 0 ? Math.round((ok / total) * 100) : 0,
    averageLatencyMs,
    primaryErrorPath: firstError ? `${firstError.method} ${firstError.path}` : null,
  };
}

export function filterInterfaces(
  entries: readonly ProviderInterfaceEntry[],
  filters: {
    readonly platform: ProviderPlatform;
    readonly status: 'all' | InterfaceHealthStatus;
    readonly area: string;
    readonly query: string;
  },
): ProviderInterfaceEntry[] {
  const normalizedQuery = filters.query.trim().toLowerCase();
  return entries.filter((entry) => {
    if (entry.platform !== filters.platform) return false;
    if (filters.status !== 'all' && entry.status !== filters.status) return false;
    if (filters.area !== 'all' && entry.area !== filters.area) return false;
    if (!normalizedQuery) return true;
    const haystack = [entry.name, entry.path, entry.area, entry.method, ...entry.codeRefs]
      .join(' ')
      .toLowerCase();
    return haystack.includes(normalizedQuery);
  });
}

export function applyProbeResults(
  entries: readonly ProviderInterfaceEntry[],
  results: readonly InterfaceProbeResult[],
): ProviderInterfaceEntry[] {
  const byId = new Map(results.map((result) => [result.id, result]));
  return entries.map((entry) => {
    const probe = byId.get(entry.id);
    if (!probe) return entry;
    const presentation = statusBadgePresentation(probe.status, entry.lifecycle);
    const historyEntry: InterfaceProbeHistoryEntry = {
      checkedAt: probe.checkedAt,
      status: probe.status,
      httpStatus: probe.httpStatus,
      latencyMs: probe.latencyMs,
      note: probe.summary,
    };
    return {
      ...entry,
      status: probe.status,
      statusLabel: presentation.label,
      lastHttpSummary: probe.summary,
      latencyMs: probe.latencyMs,
      latencyHistory: [...entry.latencyHistory, probe.latencyMs].slice(-5),
      lastCheckedAt: probe.checkedAt,
      liveSteps: [...probe.steps],
      history: [historyEntry, ...entry.history].slice(0, 8),
    };
  });
}

export function parseProbeResponse(input: unknown): InterfaceProbeResponse {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Ungültige Antwort der Schnittstellenprüfung.');
  }
  const record = input as Record<string, unknown>;
  if (typeof record['checkedAt'] !== 'string' || !Array.isArray(record['results'])) {
    throw new Error('Ungültige Antwort der Schnittstellenprüfung.');
  }
  const results: InterfaceProbeResult[] = [];
  for (const raw of record['results']) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const status = item['status'];
    if (
      typeof item['id'] !== 'string' ||
      (status !== 'ok' && status !== 'warn' && status !== 'error') ||
      typeof item['latencyMs'] !== 'number' ||
      !Number.isFinite(item['latencyMs']) ||
      typeof item['checkedAt'] !== 'string' ||
      typeof item['summary'] !== 'string'
    ) {
      continue;
    }
    const httpStatus = item['httpStatus'];
    const steps = Array.isArray(item['steps'])
      ? item['steps'].filter((step): step is string => typeof step === 'string')
      : [];
    results.push({
      id: item['id'],
      status,
      httpStatus: typeof httpStatus === 'number' && Number.isFinite(httpStatus) ? httpStatus : null,
      latencyMs: Math.max(0, Math.round(item['latencyMs'])),
      checkedAt: item['checkedAt'],
      summary: item['summary'],
      steps,
    });
  }
  return { checkedAt: record['checkedAt'], results };
}

export function parseBundleScanResult(input: unknown): BundleScanResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Ungültige Antwort beim Web-Skript-Abgleich.');
  }
  const record = input as Record<string, unknown>;
  const status = record['status'];
  if (
    typeof record['checkedAt'] !== 'string' ||
    (status !== 'ok' && status !== 'blocked' && status !== 'unavailable') ||
    typeof record['scannedScripts'] !== 'number' ||
    typeof record['note'] !== 'string'
  ) {
    throw new Error('Ungültige Antwort beim Web-Skript-Abgleich.');
  }
  const stringList = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  return {
    checkedAt: record['checkedAt'],
    status,
    scannedScripts: record['scannedScripts'],
    knownPathsFound: stringList(record['knownPathsFound']),
    unknownPaths: stringList(record['unknownPaths']),
    note: record['note'],
  };
}
