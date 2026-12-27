import { DatePipe } from '@angular/common';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import {
  LucideArrowLeft,
  LucideCheck,
  LucideImage,
  LucideRotateCcw,
  LucideUserPlus,
} from '@lucide/angular';
import { PreparedReadService } from '../../../core/services/prepared-read.service';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { LoadingIndicatorComponent } from '../../../shared/components/loading-indicator/loading-indicator.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { CommunityApiService } from '../community-api.service';
import type { TicketDetail } from '../community-contracts';
import { communityReadKey } from '../community-page-reads';
import { MessageBubbleComponent } from '../components/message-bubble/message-bubble.component';
import { TicketReplyComponent } from './ticket-reply.component';
import { ticketTones, ticketLabel } from './ticket-status';

type TicketAction = 'solve' | 'reopen' | 'take';

@Component({
  selector: 'app-ticket-conversation',
  imports: [
    BadgeComponent,
    ButtonComponent,
    DatePipe,
    LoadingIndicatorComponent,
    MessageBubbleComponent,
    ModalShellComponent,
    TicketReplyComponent,
  ],
  host: { class: 'flex min-h-0 min-w-0 flex-1 flex-col' },
  templateUrl: './ticket-conversation.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TicketConversationComponent {
  readonly ticketId = input.required<number>();
  readonly messageId = input<number>();
  readonly compact = input(false);
  readonly admin = input(false);
  readonly changed = output<void>();
  readonly back = output<void>();
  readonly seen = output<number>();
  private readonly api = inject(CommunityApiService);
  private readonly prepared = inject(PreparedReadService);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  private readonly log = viewChild<ElementRef<HTMLElement>>('history');
  private request = 0;
  private latestRead = '';
  private scrollAfterRender: 'end' | number | null = null;
  private lastJump?: number;
  private readonly reload = signal(0);

  protected readonly detail = signal<TicketDetail | null>(null);
  protected readonly failed = signal(false);
  protected readonly older = signal(false);
  protected readonly busy = signal<TicketAction | null>(null);
  protected readonly downloading = signal(false);
  protected readonly preview = signal<string | null>(null);
  protected readonly tones = ticketTones;
  protected readonly label = ticketLabel;
  protected readonly backIcon = LucideArrowLeft;
  protected readonly takeIcon = LucideUserPlus;
  protected readonly solveIcon = LucideCheck;
  protected readonly reopenIcon = LucideRotateCcw;
  protected readonly imageIcon = LucideImage;

  constructor() {
    effect(() => {
      this.ticketId();
      this.admin();
      untracked(() => {
        this.detail.set(null);
        this.latestRead = '';
        this.lastJump = undefined;
        this.closePreview();
      });
    });
    effect(() => {
      this.api.revision();
      this.reload();
      const id = this.ticketId();
      const admin = this.admin();
      untracked(() => void this.load(id, admin));
    });
    afterRenderEffect(() => {
      const thread = this.detail();
      const target = this.messageId();
      const el = this.log()?.nativeElement;
      if (!target) this.lastJump = undefined;
      if (!el || !thread) return;
      if (target && this.lastJump !== target) {
        if (thread.more && thread.messages[0]?.id > target) {
          untracked(() => this.more());
          return;
        }
        this.lastJump = target;
        const message = el.querySelector<HTMLElement>('[data-ticket-message-id="' + target + '"]');
        if (message) {
          el.scrollTop +=
            message.getBoundingClientRect().top -
            el.getBoundingClientRect().top -
            el.clientHeight / 3;
          this.scrollAfterRender = null;
          return;
        }
      }
      if (this.scrollAfterRender === null) return;
      el.scrollTop =
        this.scrollAfterRender === 'end'
          ? el.scrollHeight
          : el.scrollHeight - this.scrollAfterRender;
      this.scrollAfterRender = null;
    });
    this.destroy.onDestroy(() => {
      this.request++;
      this.closePreview();
    });
  }

  protected retry() {
    this.reload.update((v) => v + 1);
  }
  protected more() {
    const first = this.detail()?.messages[0];
    if (first && !this.older()) void this.load(this.ticketId(), this.admin(), first.id);
  }
  private async load(id: number, admin: boolean, before?: number) {
    const request = ++this.request;
    this.failed.set(false);
    this.older.set(!!before);
    const payload = { admin, id, before };
    const key = communityReadKey('ticket_get', payload);
    const prepared = this.prepared.take<TicketDetail>(key);
    if (prepared) {
      this.show(prepared.value, before);
      void this.markRead(prepared.value, admin);
      return;
    }
    try {
      const data = await this.prepared.read(key, () =>
        this.api.request<TicketDetail>('ticket_get', payload),
      );
      if (request !== this.request || id !== this.ticketId()) return;
      this.show(data, before);
      if (!before) await this.markRead(data, admin);
    } catch {
      if (request !== this.request) return;
      if (before) this.toast.error('Ältere Nachrichten konnten nicht geladen werden.');
      else {
        this.failed.set(true);
        this.detail.set(null);
        this.closePreview();
      }
    } finally {
      if (request === this.request) this.older.set(false);
    }
  }
  private show(data: TicketDetail, before?: number) {
    const log = this.log()?.nativeElement;
    const current = this.detail();
    if (before && current) {
      this.scrollAfterRender = log ? log.scrollHeight - log.scrollTop : null;
      this.detail.set({
        ...current,
        messages: [...data.messages, ...current.messages],
        more: data.more && data.messages[0]?.id < before,
      });
      return;
    }
    if (!log || log.scrollHeight - log.scrollTop - log.clientHeight < 60)
      this.scrollAfterRender = 'end';
    const first = data.messages[0]?.id;
    const previous =
      first && current?.messages.some((m) => m.id === first)
        ? current.messages.filter((m) => m.id < first)
        : [];
    this.detail.set(
      previous.length && current
        ? { ...data, messages: [...previous, ...data.messages], more: current.more }
        : data,
    );
  }
  private async markRead({ ticket }: TicketDetail, admin: boolean) {
    const readKey = ticket.id + ':' + ticket.updatedAt;
    if (this.latestRead === readKey) return;
    this.latestRead = readKey;
    try {
      await this.api.markRead(admin ? 'team' : 'tickets', String(ticket.id));
      if (!this.destroy.destroyed) this.seen.emit(ticket.id);
    } catch {
      this.latestRead = '';
    }
  }
  protected refresh() {
    this.scrollAfterRender = 'end';
    this.changed.emit();
    this.retry();
  }
  protected async update(action: TicketAction) {
    if (this.busy()) return;
    const id = this.ticketId();
    this.busy.set(action);
    try {
      await this.api.request('ticket_state', { admin: this.admin(), id, action });
      const message = {
        solve: ' als gelöst markiert.',
        reopen: ' wieder geöffnet.',
        take: ' übernommen.',
      };
      this.toast.success('FB-' + id + message[action]);
      this.refresh();
    } catch {
      this.toast.error('FB-' + id + ' konnte nicht aktualisiert werden.');
      this.retry();
    } finally {
      this.busy.set(null);
    }
  }
  protected async showPreview(path: string) {
    if (this.downloading()) return;
    const id = this.ticketId();
    this.downloading.set(true);
    try {
      const blob = await this.api.download(path);
      if (!this.destroy.destroyed && this.detail()?.ticket.id === id) {
        this.closePreview();
        this.preview.set(URL.createObjectURL(blob));
      }
    } catch {
      this.toast.error('Screenshot konnte nicht geladen werden.');
    } finally {
      this.downloading.set(false);
    }
  }
  protected closePreview() {
    const url = this.preview();
    if (url) URL.revokeObjectURL(url);
    this.preview.set(null);
  }
}
