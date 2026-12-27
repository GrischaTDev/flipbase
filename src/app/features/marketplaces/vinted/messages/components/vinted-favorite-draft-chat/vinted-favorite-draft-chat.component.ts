import { CurrencyPipe, DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { LucideArrowLeft, LucideSend, LucideTag, LucideUser } from '@lucide/angular';
import { formatConversationTime } from '../vinted-messages/vinted-message-time';
import {
  BadgeComponent,
  type BadgeTone,
} from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { LoadingIndicatorComponent } from '../../../../../../shared/components/loading-indicator/loading-indicator.component';
import { ProductThumbnailComponent } from '../../../../../../shared/components/product-thumbnail/product-thumbnail.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import {
  isFavoriteChatMessagePending,
  isFavoriteChatOfferPending,
  type FavoriteChatDraft,
  type FavoriteChatDraftScope,
  type FavoriteChatRequest,
  hasForbiddenMessageCharacters,
} from '../../models/vinted-favorite-chat-draft';
import {
  FavoriteChatDraftApiError,
  VintedFavoriteChatDraftApiService,
} from '../../services/vinted-favorite-chat-draft-api.service';
import { VintedChatPendingBubbleComponent } from '../vinted-chat-pending-bubble/vinted-chat-pending-bubble.component';
import {
  VintedFavoriteOfferDialogComponent,
  type FavoriteOfferSubmission,
} from '../vinted-favorite-offer-dialog/vinted-favorite-offer-dialog.component';

interface BubbleStatus {
  readonly pending: boolean;
  readonly label: string;
  readonly tone: BadgeTone;
}

/** Abstand der Statusabfrage, solange ein Auftrag läuft beziehungsweise auf das Gespräch gewartet wird. */
const pendingPollMs = 5_000;
const conversationPollMs = 15_000;

/**
 * Chat-Entwurf mit einer Person, die einen Artikel favorisiert hat. Auf Vinted
 * entsteht das Gespräch erst mit der ersten Nachricht oder dem ersten Angebot.
 */
@Component({
  selector: 'app-vinted-favorite-draft-chat',
  templateUrl: './vinted-favorite-draft-chat.component.html',
  imports: [
    CurrencyPipe,
    DatePipe,
    ReactiveFormsModule,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    LoadingIndicatorComponent,
    ProductThumbnailComponent,
    TextFieldComponent,
    VintedChatPendingBubbleComponent,
    VintedFavoriteOfferDialogComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block h-full min-h-0 min-w-0' },
})
export class VintedFavoriteDraftChatComponent {
  private readonly api = inject(VintedFavoriteChatDraftApiService);

  readonly scope = input.required<FavoriteChatDraftScope>();
  readonly accountLabel = input<string | null>(null);
  readonly accountBanned = input(false);
  /** Das Gespräch existiert inzwischen; die Seite wechselt in den normalen Chat. */
  readonly conversationReady = output<string>();
  readonly back = output<void>();

  readonly backIcon = LucideArrowLeft;
  readonly sendIcon = LucideSend;
  readonly offerIcon = LucideTag;
  readonly userIcon = LucideUser;

  readonly draft = signal<FavoriteChatDraft | null>(null);
  readonly loading = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly sending = signal(false);
  readonly sendError = signal<string | null>(null);
  readonly offerDialogOpen = signal(false);
  readonly composer = new FormControl('', {
    nonNullable: true,
    validators: [Validators.maxLength(2000)],
  });

  private readonly composerText = toSignal(this.composer.valueChanges, { initialValue: '' });
  private revision = 0;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;

  readonly request = computed(() => this.draft()?.request ?? null);
  readonly partnerName = computed(() => this.draft()?.actorName ?? 'Neues Gespräch');
  readonly partnerProfileUrl = computed(() => {
    const actorId = this.draft()?.actorId;
    return actorId ? `https://www.vinted.de/member/${actorId}` : null;
  });
  readonly partnerSubtitle = computed(() => {
    const draft = this.draft();
    if (!draft) return null;
    const parts: string[] = [];
    if (draft.actorLastActiveAt) {
      parts.push(`Zuletzt aktiv ${formatConversationTime(draft.actorLastActiveAt, Date.now())}`);
    }
    if (draft.actorFeedbackCount !== null && draft.actorFeedbackCount > 0) {
      const rating =
        draft.actorFeedbackReputation !== null
          ? `${(draft.actorFeedbackReputation * 5).toFixed(1).replace('.', ',')} ★ · `
          : '';
      parts.push(
        `${rating}${draft.actorFeedbackCount} ${draft.actorFeedbackCount === 1 ? 'Bewertung' : 'Bewertungen'}`,
      );
    }
    return parts.length ? parts.join(' · ') : null;
  });
  readonly canOffer = computed(() => {
    const draft = this.draft();
    return !!draft && draft.priceCents !== null && draft.currency === 'EUR';
  });
  readonly canStart = computed(() => !!this.draft()?.canStart && !this.accountBanned());
  readonly messageStatus = computed<BubbleStatus | null>(() => {
    const request = this.request();
    return request?.text ? this.statusOfMessage(request) : null;
  });
  readonly offerStatus = computed<BubbleStatus | null>(() => {
    const request = this.request();
    return request?.offerPriceCents ? this.statusOfOffer(request) : null;
  });

  constructor() {
    effect(() => {
      if (this.canStart()) this.composer.enable({ emitEvent: false });
      else this.composer.disable({ emitEvent: false });
    });
    effect(() => {
      const scope = this.scope();
      untracked(() => void this.load(scope, true));
    });
    inject(DestroyRef).onDestroy(() => {
      this.revision += 1;
      this.clearPoll();
    });
  }

  retry(): void {
    void this.load(this.scope(), true);
  }

  readonly composerError = computed(() => {
    const value = this.composerText();
    if (value.length > 2000) return 'Die Nachricht darf höchstens 2.000 Zeichen enthalten.';
    if (hasForbiddenMessageCharacters(value)) return 'Die Nachricht enthält ungültige Zeichen.';
    return null;
  });
  readonly canSendMessage = computed(
    () =>
      this.canStart() &&
      !this.sending() &&
      !!this.composerText().trim() &&
      this.composerError() === null,
  );

  async sendMessage(): Promise<void> {
    if (!this.canSendMessage()) return;
    if (await this.start(this.composer.value, null)) this.composer.reset();
  }

  openOffer(): void {
    this.sendError.set(null);
    this.offerDialogOpen.set(true);
  }

  async sendOffer(offer: FavoriteOfferSubmission): Promise<void> {
    if (await this.start(offer.text, offer.priceCents)) this.offerDialogOpen.set(false);
  }

  private async start(text: string, offerPriceCents: number | null): Promise<boolean> {
    const scope = this.scope();
    const revision = this.revision;
    this.sending.set(true);
    this.sendError.set(null);
    try {
      const draft = await this.api.start(scope, crypto.randomUUID(), text, offerPriceCents);
      if (revision !== this.revision) return false;
      this.apply(scope, draft);
      return true;
    } catch (error) {
      if (revision !== this.revision) return false;
      this.sendError.set(this.errorMessage(error));
      // Der Stand kann sich geändert haben, etwa durch ein inzwischen vorhandenes Gespräch.
      void this.load(scope, false);
      return false;
    } finally {
      if (revision === this.revision) this.sending.set(false);
    }
  }

  private async load(scope: FavoriteChatDraftScope, showLoading: boolean): Promise<void> {
    const revision = showLoading ? ++this.revision : this.revision;
    this.clearPoll();
    if (showLoading) {
      this.loading.set(true);
      this.loadError.set(null);
      this.sendError.set(null);
      this.draft.set(null);
      this.offerDialogOpen.set(false);
    }
    try {
      const draft = await this.api.read(scope);
      if (revision !== this.revision) return;
      this.apply(scope, draft);
    } catch (error) {
      if (revision !== this.revision) return;
      if (showLoading || !this.draft()) this.loadError.set(this.errorMessage(error));
      else this.schedulePoll(scope, conversationPollMs);
    } finally {
      if (revision === this.revision) this.loading.set(false);
    }
  }

  private apply(scope: FavoriteChatDraftScope, draft: FavoriteChatDraft): void {
    this.draft.set(draft);
    this.loadError.set(null);
    if (draft.conversationId) {
      this.clearPoll();
      this.conversationReady.emit(draft.conversationId);
      return;
    }
    const request = draft.request;
    if (!request) return;
    if (isFavoriteChatMessagePending(request.state) || isFavoriteChatOfferPending(request))
      this.schedulePoll(scope, pendingPollMs);
    else if (request.state === 'sent') this.schedulePoll(scope, conversationPollMs);
  }

  private schedulePoll(scope: FavoriteChatDraftScope, delay: number): void {
    this.clearPoll();
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      void this.load(scope, false);
    }, delay);
  }

  private clearPoll(): void {
    if (this.pollTimer !== null) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }

  private statusOfMessage(request: FavoriteChatRequest): BubbleStatus {
    if (isFavoriteChatMessagePending(request.state))
      return { pending: true, label: 'Wird gesendet …', tone: 'neutral' };
    switch (request.state) {
      case 'sent':
        return { pending: false, label: 'Gesendet', tone: 'success' };
      case 'outcome_unknown':
        return {
          pending: false,
          label: 'Versandstatus unklar – bitte auf Vinted prüfen',
          tone: 'caution',
        };
      default:
        return { pending: false, label: 'Nicht gesendet', tone: 'critical' };
    }
  }

  private statusOfOffer(request: FavoriteChatRequest): BubbleStatus {
    if (isFavoriteChatOfferPending(request))
      return { pending: true, label: 'Wird gesendet …', tone: 'neutral' };
    if (request.state === 'outcome_unknown' || request.offerState === 'outcome_unknown')
      return {
        pending: false,
        label: 'Versandstatus unklar – bitte auf Vinted prüfen',
        tone: 'caution',
      };
    return request.offerState === 'sent'
      ? { pending: false, label: 'Gesendet', tone: 'success' }
      : { pending: false, label: 'Nicht gesendet', tone: 'critical' };
  }

  private errorMessage(error: unknown): string {
    return error instanceof FavoriteChatDraftApiError
      ? error.message
      : 'Der Chat-Entwurf konnte nicht geladen werden.';
  }
}
