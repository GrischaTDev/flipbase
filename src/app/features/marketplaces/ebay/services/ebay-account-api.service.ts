import { Injectable, inject } from '@angular/core';
import { PendingRead, workspaceValue } from '../../../../core/services/pending-read';
import { SupabaseService } from '../../../../core/services/supabase.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import type { AccountScope } from '../../shared/models/marketplace.models';
import { parseEbayOrderBooking } from '../models/ebay-order-import-response';
import {
  parseEbayInbox,
  parseEbayConversationMessages,
  parseEbaySentMessage,
} from '../models/ebay-messages-response';
import type { EbayConversationType } from '../../../../../../supabase/functions/_shared/ebay-message-contracts';
import type { EbayListingDraft } from '../../../../../../supabase/functions/_shared/ebay-listing-creation-contracts';
import {
  creationScope,
  parseEbayCategoryDetails,
  parseEbayListingCheck,
  parseEbayListingSettings,
  parseEbayOptions,
} from '../models/ebay-listing-creation-response';
import {
  parseEbayAuthorization,
  parseEbayListing,
  parseEbayOrder,
  parseEbayPage,
  parseEbayStatus,
  parseEbayListingDetails,
  parseEbayTrafficReport,
  parseEbayImageUpload,
  parseEbayTrafficOverview,
} from '../models/ebay-response';
import type {
  EbayListingUpdate,
  EbayTrafficDays,
} from '../../../../../../supabase/functions/_shared/ebay-contracts';
import {
  parseEbayListingPerformance,
  parseEbayAdvertisingReport,
} from '../models/ebay-performance-response';
import { limitParallelReads } from '../../shared/services/limit-parallel-reads';

/** Wartezeiten, bis eine beschäftigte Kontoverbindung erneut gefragt wird. */
const BUSY_RETRY_DELAYS_MS = [1_000, 2_000, 4_000];

const ERROR_MESSAGES: Record<string, string> = {
  invalid_response:
    'eBay hat geantwortet, aber Flipbase konnte die Antwort nicht auswerten. Versuche den Abruf erneut.',
  not_configured: 'Die eBay-Anbindung ist auf dem Server noch nicht eingerichtet.',
  unauthorized: 'Melde dich erneut bei Flipbase an.',
  forbidden: 'Du hast keinen Zugriff auf dieses Konto.',
  needs_login:
    'Deine eBay-Freigabe ist abgelaufen oder wurde widerrufen. Verbinde dein Konto erneut.',
  scope_missing:
    'eBay hat den erforderlichen Zugriff nicht freigegeben. Verbinde dein Konto erneut und erlaube die neuen Funktionen.',
  listing_not_owned: 'Dieses Inserat konnte deinem verbundenen eBay-Konto nicht zugeordnet werden.',
  listing_not_editable:
    'Diese Änderung ist für das Inserat nicht möglich. Variantenpreise und einige Angebotsarten müssen bei eBay bearbeitet werden.',
  listing_changed:
    'Das Inserat wurde inzwischen geändert. Lade es erneut, bevor Du deine Änderungen überträgst.',
  listing_review_changed:
    'Die eBay-Kontoverbindung, Gebühren oder Hinweise haben sich geändert. Prüfe das Inserat erneut und bestätige den neuen Stand.',
  revision_rejected:
    'eBay hat die Änderung abgelehnt. Prüfe, ob bereits Verkäufe, Gebote oder Preisvorschläge vorliegen oder das Inserat von einer anderen Anwendung verwaltet wird.',
  save_unconfirmed:
    'Die Änderung wurde nicht eindeutig bestätigt. Prüfe das Inserat bei eBay und lade es erneut, bevor Du nochmals speicherst.',
  image_rejected: 'eBay hat dieses Bild abgelehnt. Prüfe Format, Größe und Bildabmessungen.',
  message_rejected:
    'eBay hat die Nachricht oder das Gespräch abgelehnt. Lade den Verlauf neu und prüfe die Angaben.',
  message_send_unconfirmed:
    'eBay hat den Versand nicht eindeutig bestätigt. Prüfe den Verlauf bei eBay, bevor Du erneut sendest.',
  listing_creation_rejected:
    'eBay hat das Inserat abgelehnt. Prüfe Kategorie, Merkmale und Versandrichtlinien.',
  invalid_request: 'Die eBay-Anfrage enthält ungültige Angaben. Prüfe deine Eingaben.',
  connection_busy_or_unavailable:
    'Deine Verbindung ist gerade beschäftigt oder benötigt eine neue Anmeldung. Lade den Status erneut.',
  connection_changed:
    'Die Kontoverbindung wurde während des Abrufs geändert. Lade den Status erneut.',
  provider_unavailable:
    'eBay konnte die Daten gerade nicht bereitstellen. Versuche es später erneut.',
};
export class EbayAccountRequestError extends Error {
  constructor(
    readonly code: string | null,
    message: string,
  ) {
    super(message);
  }
}

/** Vorübergehend: Zugang und Zuordnung gelten weiter, ein bekannter Stand darf stehen bleiben. */
export function isTemporaryEbayFailure(error: unknown): boolean {
  return (
    error instanceof EbayAccountRequestError &&
    [null, 'connection_busy_or_unavailable', 'provider_unavailable', 'request_failed'].includes(
      error.code,
    )
  );
}

@Injectable({ providedIn: 'root' })
export class EbayAccountApiService {
  private readonly client = inject(SupabaseService).client;
  private readonly workspace = inject(WorkspaceService);
  private readonly pendingStatus = new PendingRead<ReturnType<typeof parseEbayStatus>>();
  private readonly activeConnection = workspaceValue<string | null>(this.workspace, null);
  readonly connectionKey = this.activeConnection.asReadonly();
  private statusRevision = 0;
  private readonly pendingStatistics = new Map<string, PendingRead<unknown>>();
  private readonly oneStatisticsRead = limitParallelReads(1);
  private async request(body: Record<string, unknown> | FormData): Promise<unknown> {
    const { data, error } = await this.client.functions.invoke('ebay-account', { body });
    if (error) {
      let code: string | null = null;
      if ('context' in error && error.context instanceof Response) {
        try {
          const result: unknown = await error.context.json();
          if (
            result &&
            typeof result === 'object' &&
            'error' in result &&
            typeof result.error === 'string'
          )
            code = result.error;
        } catch {
          /* Eine Gateway-Antwort muss kein JSON enthalten. */
        }
      }
      throw new EbayAccountRequestError(
        code,
        (code && ERROR_MESSAGES[code]) ||
          'Die eBay-Anbindung ist gerade nicht erreichbar. Lade den Status erneut.',
      );
    }
    return data;
  }
  /**
   * Der Server lässt je Kontoverbindung nur einen Abruf zugleich zu und lehnt weitere ab. Deshalb
   * laufen die Statistikabrufe nacheinander; ein gleicher noch laufender Abruf wird mitgenutzt.
   */
  private readStatistics(body: Record<string, unknown>): Promise<unknown> {
    const key = JSON.stringify(body);
    const pending = this.pendingStatistics.get(key) ?? new PendingRead<unknown>();
    this.pendingStatistics.set(key, pending);
    return pending.run(this.workspace.readContext(), () =>
      this.oneStatisticsRead(() => this.requestOnceFree(body)),
    );
  }
  /** Die Ablehnung fällt vor jedem Zugriff auf eBay, ein erneuter Versuch löst nichts doppelt aus. */
  private async requestOnceFree(body: Record<string, unknown>): Promise<unknown> {
    const context = this.workspace.readContext();
    for (const delay of BUSY_RETRY_DELAYS_MS) {
      try {
        return await this.request(body);
      } catch (error) {
        const busy =
          error instanceof EbayAccountRequestError &&
          error.code === 'connection_busy_or_unavailable';
        if (!busy) throw error;
        await new Promise<void>((resolve) => setTimeout(resolve, delay));
        if (context !== this.workspace.readContext()) throw error;
      }
    }
    return this.request(body);
  }
  loadStatus(workspaceId: string) {
    const context = this.workspace.readContext();
    if (context?.workspaceId !== workspaceId)
      return Promise.reject(
        new EbayAccountRequestError('connection_changed', ERROR_MESSAGES['connection_changed']),
      );
    return this.pendingStatus.run(context, async () => {
      const revision = ++this.statusRevision;
      const response = await this.request({ action: 'status', workspaceId }).catch(
        (error: unknown) => {
          if (
            context === this.workspace.readContext() &&
            revision === this.statusRevision &&
            error instanceof EbayAccountRequestError &&
            ['forbidden', 'unauthorized', 'needs_login', 'connection_changed'].includes(
              error.code ?? '',
            )
          )
            this.activeConnection.set(null);
          throw error;
        },
      );
      if (revision !== this.statusRevision || context !== this.workspace.readContext())
        throw new EbayAccountRequestError(
          'connection_changed',
          ERROR_MESSAGES['connection_changed'],
        );
      const status = parseEbayStatus(response, workspaceId);
      const account = status.connection;
      this.activeConnection.set(
        account
          ? JSON.stringify([
              workspaceId,
              account.connectionId,
              account.authorizationVersion,
              account.status,
            ])
          : null,
      );
      return status;
    });
  }
  async loadListingSettings(scope: AccountScope) {
    return parseEbayListingSettings(
      await this.request({ action: 'listing_settings', ...scope }),
      scope,
    );
  }
  async searchCategories(scope: AccountScope, query: string) {
    const result = creationScope(
      await this.request({ action: 'listing_categories', ...scope, query }),
      scope,
    );
    return parseEbayOptions(result['categories']);
  }
  async loadCategoryDetails(scope: AccountScope, categoryId: string) {
    return parseEbayCategoryDetails(
      await this.request({ action: 'listing_category', ...scope, categoryId }),
      scope,
    );
  }
  async checkNewListing(scope: AccountScope, draft: EbayListingDraft, reviewHash?: string) {
    return parseEbayListingCheck(
      await this.request({
        action: reviewHash ? 'listing_create' : 'listing_validate',
        ...scope,
        draft,
        reviewHash,
      }),
      scope,
    );
  }
  async findCreatedListing(scope: AccountScope, key: string): Promise<string | null> {
    const result = creationScope(
      await this.request({ action: 'listing_created', ...scope, key }),
      scope,
    );
    if (result['listingId'] === null) return null;
    if (typeof result['listingId'] !== 'string' || !/^\d{1,20}$/.test(result['listingId']))
      throw new Error('Ungültiger Veröffentlichungsstatus.');
    return result['listingId'];
  }
  async uploadDraftImage(scope: AccountScope, image: File) {
    const form = new FormData();
    form.set('action', 'draft_image');
    form.set('workspaceId', scope.workspaceId);
    form.set('connectionId', scope.connectionId);
    form.set('image', image);
    return parseEbayImageUpload(await this.request(form), scope);
  }
  async loadInbox(
    scope: AccountScope,
    type: EbayConversationType,
    unreadOnly: boolean,
    offset = 0,
  ) {
    return parseEbayInbox(
      await this.request({ action: 'inbox', ...scope, type, unreadOnly, offset }),
      scope,
      type,
    );
  }
  async loadConversation(
    scope: AccountScope,
    conversationId: string,
    type: EbayConversationType,
    offset = 0,
  ) {
    return parseEbayConversationMessages(
      await this.request({ action: 'conversation', ...scope, conversationId, type, offset }),
      scope,
      conversationId,
      type,
    );
  }
  async sendReply(scope: AccountScope, conversationId: string, text: string) {
    return parseEbaySentMessage(
      await this.request({
        action: 'message_send',
        ...scope,
        conversationId,
        type: 'FROM_MEMBERS',
        text,
      }),
      scope,
    );
  }
  async markConversationRead(
    scope: AccountScope,
    conversationId: string,
    type: EbayConversationType,
  ) {
    const result = await this.request({
      action: 'conversation_read',
      ...scope,
      conversationId,
      type,
    });
    if (
      !result ||
      typeof result !== 'object' ||
      !('ok' in result) ||
      result.ok !== true ||
      !('workspaceId' in result) ||
      result.workspaceId !== scope.workspaceId ||
      !('connectionId' in result) ||
      result.connectionId !== scope.connectionId
    )
      throw new EbayAccountRequestError('invalid_response', ERROR_MESSAGES['invalid_response']);
  }
  async loadOrderStatus(scope: AccountScope, orderId: string) {
    return parseEbayOrderBooking(await this.request({ action: 'order_status', ...scope, orderId }));
  }
  async connect(workspaceId: string): Promise<string> {
    return parseEbayAuthorization(await this.request({ action: 'connect', workspaceId }));
  }
  async disconnect(scope: AccountScope): Promise<void> {
    const context = this.workspace.readContext();
    const result = await this.request({ action: 'disconnect', ...scope });
    if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true)
      throw new Error('Die Trennung wurde nicht bestätigt. Lade den Status erneut.');
    if (context === this.workspace.readContext()) {
      this.statusRevision++;
      this.pendingStatus.invalidate();
      this.activeConnection.set(null);
    }
  }
  async requestRefresh(scope: AccountScope, kind: 'listings' | 'orders'): Promise<void> {
    const result = await this.request({ action: 'refresh', ...scope, kind });
    if (
      !result ||
      typeof result !== 'object' ||
      !('requested' in result) ||
      result.requested !== true ||
      !('workspaceId' in result) ||
      result.workspaceId !== scope.workspaceId ||
      !('connectionId' in result) ||
      result.connectionId !== scope.connectionId
    )
      throw new EbayAccountRequestError('invalid_response', ERROR_MESSAGES['invalid_response']);
  }
  async loadListings(scope: AccountScope, page = 1) {
    return parseEbayPage(
      await this.request({ action: 'listings', ...scope, page }),
      scope,
      parseEbayListing,
    );
  }
  async loadOrders(scope: AccountScope, page = 1) {
    return parseEbayPage(
      await this.request({ action: 'orders', ...scope, page }),
      scope,
      parseEbayOrder,
    );
  }
  async loadListingDetails(scope: AccountScope, listingId: string) {
    return parseEbayListingDetails(
      await this.request({ action: 'listing_detail', ...scope, listingId }),
      scope,
      listingId,
    );
  }
  async updateListing(
    scope: AccountScope,
    listingId: string,
    update: EbayListingUpdate,
  ): Promise<string | null> {
    const response = await this.request({ action: 'listing_update', ...scope, listingId, update });
    if (
      !response ||
      typeof response !== 'object' ||
      !('ok' in response) ||
      response.ok !== true ||
      !('workspaceId' in response) ||
      response.workspaceId !== scope.workspaceId ||
      !('connectionId' in response) ||
      response.connectionId !== scope.connectionId
    )
      throw new EbayAccountRequestError('save_unconfirmed', ERROR_MESSAGES['save_unconfirmed']);
    return 'warning' in response && typeof response.warning === 'string' ? response.warning : null;
  }
  async uploadListingImage(scope: AccountScope, listingId: string, image: File): Promise<string> {
    const form = new FormData();
    form.set('workspaceId', scope.workspaceId);
    form.set('connectionId', scope.connectionId);
    form.set('listingId', listingId);
    form.set('image', image);
    return parseEbayImageUpload(await this.request(form), scope);
  }
  async loadTraffic(scope: AccountScope, listingIds: readonly string[]) {
    return parseEbayTrafficReport(
      await this.request({ action: 'listing_traffic', ...scope, listingIds }),
      scope,
      listingIds,
    );
  }
  async loadTrafficOverview(scope: AccountScope, days: EbayTrafficDays) {
    return parseEbayTrafficOverview(
      await this.readStatistics({ action: 'traffic_overview', ...scope, days }),
      scope,
      days,
    );
  }
  async loadListingPerformance(scope: AccountScope, days: EbayTrafficDays) {
    return parseEbayListingPerformance(
      await this.readStatistics({ action: 'listing_performance', ...scope, days }),
      scope,
      days,
    );
  }
  async loadAdvertisingReport(scope: AccountScope, days: EbayTrafficDays) {
    return parseEbayAdvertisingReport(
      await this.readStatistics({ action: 'advertising_report', ...scope, days }),
      scope,
      days,
    );
  }
}
