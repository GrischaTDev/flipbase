import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { LucideTag } from '@lucide/angular';
import { AuthService } from '../../../../../../core/services/auth.service';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../../../shared/components/modal-shell/modal-shell.component';
import { NumberInputComponent } from '../../../../../../shared/components/number-input/number-input.component';
import type { MarketplaceEntry } from '../../../../shared/models/marketplace-read.models';
import type {
  ConversationOfferContext,
  ConversationOfferScope,
  ConversationOfferTarget,
} from '../../models/vinted-conversation-offer';
import { validateFavoriteOfferPrice as validateOfferPrice } from '../../models/vinted-favorite-chat-draft';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { VintedActionOverviewStore } from '../../../actions/services/vinted-action-overview.store';
import {
  ConversationOfferApiError,
  VintedConversationOfferApiService,
} from '../../services/vinted-conversation-offer-api.service';
import { VintedConversationOfferRequestStore } from '../../services/vinted-conversation-offer-request.store';
import { VintedLocalExtensionStore } from '../../../accounts/services/vinted-local-extension.store';
import { VintedMessagingStore } from '../../services/vinted-messaging.store';

@Component({
  selector: 'app-vinted-conversation-offer',
  templateUrl: './vinted-conversation-offer.component.html',
  imports: [ReactiveFormsModule, ButtonComponent, ModalShellComponent, NumberInputComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
})
export class VintedConversationOfferComponent {
  readonly conversation = input.required<MarketplaceEntry>();
  private readonly auth = inject(AuthService);
  private readonly accounts = inject(MarketplaceAccountStore);
  private readonly messaging = inject(VintedMessagingStore);
  private readonly local = inject(VintedLocalExtensionStore);
  private readonly api = inject(VintedConversationOfferApiService);
  private readonly requests = inject(VintedConversationOfferRequestStore);
  private readonly overview = inject(VintedActionOverviewStore);
  readonly offerIcon = LucideTag;
  readonly loading = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly priceError = signal<string | null>(null);
  readonly dialogOpen = signal(false);
  readonly offerPrice = new FormControl<number | null>(null);
  readonly offerForm = new FormGroup({ price: this.offerPrice });
  readonly dialogTarget = signal<ConversationOfferTarget | null>(null);
  private readonly snapshot = signal<{
    identity: string;
    offer: ConversationOfferContext;
  } | null>(null);
  private revision = 0;
  private destroyed = false;
  private statusReadContext: string | null = null;

  private readonly scope = computed<ConversationOfferScope | null>(() => {
    const conversation = this.conversation();
    const account = this.accounts.selectedConnection();
    return this.auth.currentUser()?.id &&
      account?.workspaceId === conversation.workspaceId &&
      account.connectionId === conversation.connectionId &&
      this.accounts.selectedConversationId() === conversation.id
      ? {
          workspaceId: conversation.workspaceId,
          connectionId: conversation.connectionId,
          conversationId: conversation.id,
        }
      : null;
  });
  private readonly identity = computed(() =>
    JSON.stringify([this.auth.currentUser()?.id, this.scope(), this.accounts.selectionVersion()]),
  );
  private readonly requestKey = computed(() => {
    const scope = this.scope();
    return scope ? this.requests.key(scope) : null;
  });
  readonly offer = computed(() =>
    this.snapshot()?.identity === this.identity() ? (this.snapshot()?.offer ?? null) : null,
  );
  readonly visible = computed(() => this.offer()?.available === true);
  readonly extensionUpdateRequired = computed(
    () =>
      this.accounts.selectedConnection()?.executionMode === 'local' &&
      !this.local.sellerOffersAvailable(),
  );
  readonly busy = computed(() => {
    const key = this.requestKey();
    return !!key && this.requests.get(key)?.inFlight === true;
  });
  readonly canSend = computed(() => {
    const offer = this.offer();
    const account = this.accounts.selectedConnection();
    const key = this.requestKey();
    return (
      !!offer?.available &&
      offer.canSend &&
      !offer.pending &&
      !this.loading() &&
      !!key &&
      !this.requests.pending(key) &&
      this.accounts.canManage() &&
      account?.status === 'connected' &&
      this.messaging.canSend() &&
      (account.executionMode === 'cloud'
        ? this.messaging.cloudSendAllowed()
        : this.local.hasValidBinding() &&
          this.local.binding()?.messagesSend === true &&
          this.local.sellerOffersAvailable())
    );
  });
  private readonly readTrigger = computed(() => {
    const conversation = this.conversation();
    const actions = this.overview
      .actions()
      .filter(
        (action) => action.source === 'negotiation' && action.conversationId === conversation.id,
      );
    return JSON.stringify([
      this.identity(),
      conversation.itemId,
      conversation.itemPrice,
      conversation.itemCurrency,
      conversation.transactionStatus,
      conversation.occurredAt,
      actions.map((action) => [action.id, action.state, action.updatedAt]),
    ]);
  });

  constructor() {
    effect(() => {
      this.identity();
      untracked(() => {
        this.dialogOpen.set(false);
        this.dialogTarget.set(null);
        this.snapshot.set(null);
        this.loadError.set(null);
        this.error.set(null);
        this.priceError.set(null);
        this.offerForm.reset();
      });
    });
    effect(() => {
      this.readTrigger();
      untracked(() => {
        const key = this.requestKey();
        if (key) this.requests.reconcile(key, this.overview.actions());
        void this.refresh();
      });
    });
    const timer = setInterval(() => {
      const key = this.requestKey();
      if (
        !key ||
        this.busy() ||
        this.loading() ||
        this.statusReadContext === this.identity() ||
        document.visibilityState === 'hidden' ||
        (!this.requests.pending(key) && !this.offer()?.pending)
      )
        return;
      void this.refreshPendingStatus(key);
    }, 15_000);
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.revision += 1;
      clearInterval(timer);
    });
  }

  private async refreshPendingStatus(key: string): Promise<void> {
    const identity = this.identity();
    this.statusReadContext = identity;
    // Beide Abfragen lesen ausschließlich den gespeicherten Stand in Flipbase.
    await Promise.allSettled([this.refresh(), this.overview.refresh()]);
    if (this.current(identity)) this.requests.reconcile(key, this.overview.actions());
    if (this.statusReadContext === identity) this.statusReadContext = null;
  }

  async refresh(): Promise<void> {
    const scope = this.scope();
    const identity = this.identity();
    const revision = ++this.revision;
    if (!scope) {
      this.loading.set(false);
      return;
    }
    const key = this.requestKey();
    const request = key ? this.requests.get(key) : null;
    // Nur ein bereits vor diesem Abruf bestätigter Auftrag darf dadurch entsperrt werden.
    const confirmedRequest =
      request?.receipt && !request.inFlight && !request.uncertain
        ? { id: request.id, receiptId: request.receipt.id }
        : null;
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const offer = await this.api.read(scope);
      if (!this.current(identity) || revision !== this.revision) return;
      this.snapshot.set({ identity, offer });
      if (key && confirmedRequest && offer.available && !offer.pending)
        this.requests.releaseConfirmed(key, confirmedRequest.id, confirmedRequest.receiptId);
    } catch (error) {
      if (!this.current(identity) || revision !== this.revision) return;
      // Ein fehlgeschlagener Abruf darf die weitere Prüfung eines bekannten Auftrags nicht stoppen.
      if (!this.offer()?.pending) this.snapshot.set(null);
      this.loadError.set(
        error instanceof ConversationOfferApiError
          ? error.message
          : 'Die Angebotsdaten konnten nicht geladen werden.',
      );
    } finally {
      if (this.current(identity) && revision === this.revision) this.loading.set(false);
    }
  }

  openOffer(): void {
    const offer = this.offer();
    const key = this.requestKey();
    if (!this.canSend() || !offer || !key || !offer.itemId || offer.originalPriceCents === null)
      return;
    const uncertain = this.requests.get(key);
    this.dialogTarget.set(
      uncertain?.uncertain
        ? uncertain.target
        : { ...offer, itemId: offer.itemId, originalPriceCents: offer.originalPriceCents },
    );
    this.offerForm.reset({ price: uncertain?.uncertain ? uncertain.priceCents / 100 : null });
    this.clearPriceError();
    this.dialogOpen.set(true);
  }

  closeOffer(): void {
    if (!this.busy()) this.dialogOpen.set(false);
  }

  clearPriceError(): void {
    this.priceError.set(null);
    this.error.set(null);
  }

  formatPrice(cents: number): string {
    return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(
      cents / 100,
    );
  }

  async sendOffer(): Promise<void> {
    const target = this.dialogTarget();
    const key = this.requestKey();
    if (!this.dialogOpen() || !target || !key || !this.canSend()) return;
    const price = validateOfferPrice(this.offerPrice.value, target.originalPriceCents);
    if (price === null) {
      this.priceError.set(this.validationMessage(target.originalPriceCents));
      return;
    }
    const request = this.requests.begin(key, target, price);
    if (!request) {
      this.error.set(
        'Eine frühere Anfrage ist noch unbestätigt. Wiederhole denselben Angebotspreis und prüfe die laufenden Aktionen.',
      );
      return;
    }
    const identity = this.identity();
    this.clearPriceError();
    try {
      const receipt = await this.api.enqueue(target, request.id, price);
      this.requests.confirm(key, request.id, receipt);
      void this.overview.refresh();
      if (this.current(identity)) this.dialogOpen.set(false);
    } catch (error) {
      const definitive = error instanceof ConversationOfferApiError && error.definitive;
      this.requests.fail(key, request.id, definitive);
      if (!this.current(identity)) return;
      this.error.set(
        error instanceof ConversationOfferApiError
          ? error.message
          : 'Die Anfrage konnte nicht bestätigt werden. Versuche dasselbe Angebot erneut.',
      );
      if (definitive) void this.refresh();
    }
  }

  private validationMessage(originalPriceCents: number): string {
    const price = this.offerPrice.value;
    if (price === null || !Number.isFinite(price)) return 'Gib einen gültigen Betrag ein.';
    if (Math.abs(price * 100 - Math.round(price * 100)) > 1e-7)
      return 'Verwende höchstens zwei Nachkommastellen.';
    const minimum = Math.ceil(originalPriceCents / 2);
    if (Math.round(price * 100) < minimum)
      return `Gib mindestens ${this.formatPrice(minimum)} ein.`;
    return `Gib weniger als ${this.formatPrice(originalPriceCents)} ein.`;
  }

  private current(identity: string): boolean {
    return !this.destroyed && identity === this.identity();
  }
}
