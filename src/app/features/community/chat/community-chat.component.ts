import { DatePipe } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  output,
  signal,
  untracked,
  viewChild,
  type TemplateRef,
} from '@angular/core';
import {
  LucideArrowLeft,
  LucideArrowRight,
  LucideArrowDown,
  LucideBan,
  LucideCheck,
  LucideDynamicIcon,
  LucideHash,
  LucideHeadset,
  LucideLightbulb,
  LucideMessagesSquare,
  LucideShieldCheck,
} from '@lucide/angular';
import { PreparedReadService } from '../../../core/services/prepared-read.service';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { CommunityRoleBadgeComponent } from './community-role-badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CardComponent } from '../../../shared/components/card/card.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { CommunityApiService } from '../community-api.service';
import { communityReadKey } from '../community-page-reads';
import { FeedbackScoreComponent } from '../feedback/feedback-score.component';
import { ChatActionsComponent } from './chat-actions.component';
import { ChatComposerComponent } from './chat-composer.component';
import { ChatContactsComponent } from './chat-contacts.component';
import { ChatMessageComponent } from './chat-message.component';
import { ChatReportComponent } from './chat-report.component';
import {
  type ChatDraft,
  type ChatMenu,
  type ChatMessage,
  type ChatPage,
  type ChatWindow,
  type ContactAction,
  type MessageAction,
  errorText,
} from './community-chat.models';

function emptyDraft(): ChatDraft {
  return { clientId: crypto.randomUUID(), body: '', mentions: [], reply: null };
}
type ViewMode = 'contacts' | 'rules' | 'restriction' | null;
type Jump = 'latest' | 'first' | 'target' | 'refresh';

@Component({
  selector: 'app-community-chat',
  imports: [
    CommunityRoleBadgeComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    ChatActionsComponent,
    ChatComposerComponent,
    ChatContactsComponent,
    ChatMessageComponent,
    ChatReportComponent,
    DatePipe,
    FeedbackScoreComponent,
    LucideDynamicIcon,
    ModalShellComponent,
  ],
  templateUrl: './community-chat.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'grid min-h-0 min-w-0 flex-1 grid-cols-1 gap-4 text-fb-text-primary xl:grid-cols-[minmax(0,1fr)_clamp(270px,25vw,348px)]',
  },
})
export class CommunityChatComponent {
  readonly admin = input(false);
  readonly direct = input(false);
  readonly messageId = input<number>();
  readonly target = input('');
  readonly popular = input<readonly { id: number; title: string; votes: number; status: string }[]>(
    [],
  );
  readonly sidebar = viewChild<TemplateRef<unknown>>('sidebar');
  readonly openChat = output<string | null>();
  readonly openPost = output<number>();
  readonly openSupport = output<void>();
  readonly openReport = output<number>();
  protected readonly icons = {
    back: LucideArrowLeft,
    arrow: LucideArrowRight,
    down: LucideArrowDown,
    ban: LucideBan,
    check: LucideCheck,
    support: LucideHeadset,
    chats: LucideMessagesSquare,
    shield: LucideShieldCheck,
    hash: LucideHash,
    idea: LucideLightbulb,
  };
  protected readonly postStatus: Record<string, string> = {
    open: 'Offen',
    review: 'In Prüfung',
    planned: 'Geplant',
    working: 'In Arbeit',
    done: 'Umgesetzt',
    declined: 'Abgelehnt',
  };
  private readonly api = inject(CommunityApiService);
  private readonly prepared = inject(PreparedReadService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly destroyed = inject(DestroyRef);
  private readonly log = viewChild<ElementRef<HTMLElement>>('log');
  private readonly composer = viewChild(ChatComposerComponent);
  private readonly drafts = new Map<string | null, ChatDraft>();
  private window: ChatWindow = {};
  private sequence = 0;
  private refreshRequested = false;
  private lastContactRead = '';
  private lastOwner = '';
  private marked = '';
  protected readonly contacts = signal<Pick<ChatPage, 'chats' | 'people'> | null>(null);
  protected readonly page = signal<ChatPage | null>(null);
  protected readonly peer = signal<string | null>(null);
  protected readonly draft = signal<ChatDraft>(emptyDraft());
  protected readonly menu = signal<ChatMenu | null>(null);
  protected readonly reporting = signal<ChatMessage | null>(null);
  protected readonly modal = signal<ViewMode>(null);
  private readonly pending = signal(false);
  /** Sichtbar lädt nur, was angefordert wurde; der laufende Abgleich bleibt im Hintergrund. */
  protected readonly opening = signal(false);
  protected readonly saving = signal(false);
  protected readonly failure = signal('');
  protected readonly highlight = signal<number | null>(null);
  protected readonly below = signal(false);
  protected readonly owner = computed(() => this.api.profile()?.id);
  protected readonly writable = computed(
    () =>
      this.page()?.access === 'paid' &&
      (!this.page()?.restriction || this.page()?.restriction?.kind === 'warn'),
  );
  protected readonly canSend = computed(() => {
    if (!this.writable()) return false;
    if (!this.peer()) return true;
    const contact = this.page()?.direct;
    return contact && !contact.blocked && (contact.status === 'new' || contact.status === 'active');
  });
  protected readonly unread = computed(
    () => this.page()?.chats.filter((c) => c.unread).length ?? 0,
  );

  constructor() {
    effect(() => {
      const direct = this.direct(),
        messageId = this.messageId(),
        target = this.target(),
        owner = this.owner(),
        admin = this.admin();
      untracked(() => {
        if (owner !== this.lastOwner) {
          this.drafts.clear();
          this.contacts.set(null);
          this.lastContactRead = '';
          this.marked = '';
          this.lastOwner = owner ?? '';
          this.draft.set(emptyDraft());
        }
        const selected = direct && !admin && target ? target : null;
        const around = selected
          ? messageId
          : !direct && /^\d+$/.test(target)
            ? Number(target)
            : undefined;
        this.switchTo(selected, around);
      });
    });
    effect(() => {
      this.api.revision();
      this.api.chatRevision();
      untracked(() => {
        if (this.page()) this.refresh();
      });
    });
    effect((onCleanup) => {
      const endsAt = this.page()?.restriction?.endsAt;
      if (!endsAt) return;
      const timer = setTimeout(
        () => this.refresh(),
        Math.max(1000, Date.parse(endsAt) - Date.now() + 250),
      );
      onCleanup(() => clearTimeout(timer));
    });
  }

  private refresh(): void {
    // Ein laufender Seitenwechsel hat Vorrang. Ereignisse in dieser Zeit bündeln.
    if (this.pending()) this.refreshRequested = true;
    else void this.load(this.window, 'refresh');
  }
  protected chooseChat(peer: string | null) {
    this.closeViews();
    this.openChat.emit(peer);
  }
  protected switchTo(peerId: string | null, around?: number): void {
    this.drafts.set(this.peer(), this.draft());
    this.peer.set(peerId);
    this.draft.set(this.drafts.get(peerId) ?? emptyDraft());
    this.closeViews();
    this.highlight.set(around ?? null);
    this.page.set(null);
    this.refreshRequested = false;
    this.below.set(false);
    this.window = around ? { aroundId: around } : {};
    if (this.owner()) void this.load(this.window, around ? 'target' : 'latest');
  }
  private closeViews(): void {
    this.reporting.set(null);
    this.menu.set(null);
    this.modal.set(null);
  }
  protected async load(range: ChatWindow = {}, jump: Jump = 'latest'): Promise<void> {
    const serial = ++this.sequence;
    const peerId = this.peer();
    const owner = this.owner();
    const current = () =>
      !this.destroyed.destroyed && this.sequence === serial && owner === this.owner();
    this.failure.set('');
    const payload = { ...range, ...(peerId ? { peerId } : {}) };
    const key = communityReadKey('chat_read', payload);
    const prepared = this.prepared.take<ChatPage>(key);
    this.pending.set(!prepared);
    this.opening.set(!prepared && jump !== 'refresh');
    if (prepared) {
      try {
        this.show(prepared.value, range, jump, current);
      } catch (error) {
        this.fail(error);
      }
      return;
    }
    try {
      const page = await this.prepared.read(key, () =>
        this.api.request<ChatPage>('chat_read', payload),
      );
      if (current()) this.show(page, range, jump, current);
    } catch (error) {
      if (current()) this.fail(error);
    } finally {
      if (current()) {
        this.pending.set(false);
        this.opening.set(false);
        if (this.refreshRequested && this.page()) {
          this.refreshRequested = false;
          afterNextRender(
            () => {
              if (current()) this.refresh();
            },
            { injector: this.injector },
          );
        }
      }
    }
  }

  private show(page: ChatPage, range: ChatWindow, jump: Jump, current: () => boolean): void {
    const peerId = this.peer();
    const previous = this.page();
    const last = page.messages.at(-1)?.id;
    const log = this.log()?.nativeElement;
    const pinned = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 48;
    const scrolled = jump === 'refresh' && !pinned;
    const anchor = scrolled ? this.scrollAnchor() : null;
    this.window = range;
    if (page.access !== 'paid') {
      this.closeViews();
      this.drafts.clear();
      this.draft.set(emptyDraft());
    } else if (
      previous &&
      this.draft().reply &&
      !page.messages.some((m) => m.id === this.draft().reply?.id)
    ) {
      this.draft.update((d) => ({ ...d, reply: null }));
    }
    this.contacts.set(page.access === 'paid' ? { chats: page.chats, people: page.people } : null);
    this.page.set(page);
    if (page.access === 'paid' && (page.peer?.id ?? null) !== peerId) {
      throw new Error('Das Gespräch ist nicht verfügbar.');
    }
    if (jump !== 'target' && jump !== 'refresh') this.highlight.set(null);
    if (jump !== 'refresh') this.below.set(false);
    if (scrolled && previous?.messages.at(-1)?.id !== last) this.below.set(true);
    afterNextRender(
      () => {
        if (!current()) return;
        const element = this.log()?.nativeElement;
        if (!element) return;
        if (jump === 'target' || jump === 'first') {
          const target = element.querySelector<HTMLElement>(
            '[data-message-id="' +
              (jump === 'target' ? range.aroundId : page.messages[0]?.id) +
              '"]',
          );
          if (target)
            element.scrollTop +=
              target.getBoundingClientRect().top -
              element.getBoundingClientRect().top -
              (jump === 'target' ? element.clientHeight / 3 : 0);
          else element.scrollTop = element.scrollHeight;
        } else if (anchor) {
          const retained = element.querySelector<HTMLElement>(
            '[data-message-id="' + anchor.id + '"]',
          );
          if (retained) element.scrollTop += retained.getBoundingClientRect().top - anchor.top;
        } else if (!scrolled && !page.hasNewer) element.scrollTop = element.scrollHeight;
        this.acknowledge();
      },
      { injector: this.injector },
    );
    if (!this.direct() && !peerId && this.target() && this.marked !== this.target()) {
      this.marked = this.target();
      void this.api.markRead('chat', this.target()).catch(() => (this.marked = ''));
    }
  }

  private fail(error: unknown): void {
    this.failure.set(errorText(error));
    this.contacts.set(null);
    this.page.set(null);
    this.closeViews();
  }

  private scrollAnchor() {
    const log = this.log()?.nativeElement;
    if (!log) return null;
    const top = log.getBoundingClientRect().top;
    const row = Array.from(log.querySelectorAll<HTMLElement>('[data-message-id]')).find(
      (el) => el.getBoundingClientRect().bottom >= top,
    );
    return row ? { id: row.dataset['messageId'], top: row.getBoundingClientRect().top } : null;
  }
  protected acknowledge(): void {
    const log = this.log()?.nativeElement;
    const page = this.page();
    if (
      !log ||
      !page ||
      page.hasNewer ||
      document.hidden ||
      log.scrollHeight - log.scrollTop - log.clientHeight > 48
    )
      return;
    this.below.set(false);
    const peerId = this.peer(),
      messageId = page.messages.at(-1)?.id;
    if (
      !peerId ||
      !messageId ||
      !page.direct?.unread ||
      this.lastContactRead === peerId + ':' + messageId
    )
      return;
    this.lastContactRead = peerId + ':' + messageId;
    void this.api
      .request('chat_contact', { peerId, action: 'read', messageId })
      .then(() => this.api.markRead('direct', peerId))
      .catch(() => {
        this.lastContactRead = '';
      });
  }

  protected async send(): Promise<void> {
    const peerId = this.peer(),
      draft = this.draft();
    if (this.saving() || !this.canSend() || !draft.body.trim()) return;
    this.saving.set(true);
    try {
      await this.api.request('chat_send', {
        body: draft.body.trim(),
        clientId: draft.clientId,
        ...(peerId
          ? { peerId }
          : { mentionIds: draft.mentions.map((person) => person.id), replyId: draft.reply?.id }),
      });
      if (this.destroyed.destroyed) return;
      this.drafts.delete(peerId);
      if (peerId === this.peer()) {
        this.draft.set(emptyDraft());
        await this.load();
      }
    } catch (error) {
      this.toast.error('Nachricht konnte nicht gesendet werden', errorText(error));
      if (!this.destroyed.destroyed) await this.load(this.window, 'refresh');
    } finally {
      this.saving.set(false);
      if (!this.destroyed.destroyed && peerId === this.peer())
        afterNextRender(() => this.composer()?.focus(), { injector: this.injector });
    }
  }
  protected async contact(action: ContactAction): Promise<void> {
    const peerId = this.peer();
    if (this.saving() || !peerId) return;
    this.saving.set(true);
    try {
      await this.api.request('chat_contact', { peerId, action });
      if (peerId !== this.peer() || this.destroyed.destroyed) return;
      if (action === 'decline') {
        this.chooseChat(null);
        return;
      }
      await this.load();
    } catch (error) {
      this.toast.error('Kontakt konnte nicht aktualisiert werden', errorText(error));
    } finally {
      this.saving.set(false);
    }
  }
  protected async messageAction(message: ChatMessage, action: MessageAction): Promise<void> {
    this.menu()?.anchor.focus({ preventScroll: true });
    this.menu.set(null);
    if (action === 'mention') this.composer()?.mention(message.author);
    if (action === 'reply') this.composer()?.setReply(message);
    if (action === 'direct') this.chooseChat(message.author.id);
    if (action === 'report') this.reporting.set(message);
    if (action === 'copy') {
      try {
        await navigator.clipboard.writeText(message.body);
        this.toast.success('Nachricht kopiert');
      } catch {
        this.toast.error('Nachricht konnte nicht kopiert werden');
      }
    }
    if (action === 'review' && !this.saving() && this.admin()) {
      this.saving.set(true);
      try {
        const response = await this.api.request<{ id: number }>('chat_report', {
          messageId: message.id,
          private: false,
          reason: 'Chatprüfung',
          body: '',
        });
        if (!this.destroyed.destroyed) this.openReport.emit(response.id);
      } catch (error) {
        this.toast.error('Prüfung konnte nicht geöffnet werden', errorText(error));
      } finally {
        this.saving.set(false);
      }
    }
  }
}
