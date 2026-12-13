import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  computed,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { LucideChevronLeft, LucideChevronRight } from '@lucide/angular';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomSearchInputComponent } from '../../../shared/components/custom-search-input/custom-search-input.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { LoadingIndicatorComponent } from '../../../shared/components/loading-indicator/loading-indicator.component';
import type { SupportTicket } from '../community-contracts';
import { CommunityList } from '../community-list';
import { CreateTicketDialogComponent } from './create-ticket-dialog.component';
import { TicketDrafts } from './ticket-reply.component';
import { TicketMessageService } from './ticket-message.service';
import { TicketConversationComponent } from './ticket-conversation.component';
import { ticketTones, ticketLabel } from './ticket-status';

@Component({
  selector: 'app-community-tickets',
  providers: [TicketDrafts, TicketMessageService],
  host: {
    class:
      'flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-fb-border-subtle bg-fb-surface text-[13px] text-fb-text-primary shadow-xs',
  },
  imports: [
    BadgeComponent,
    ButtonComponent,
    CreateTicketDialogComponent,
    CustomSearchInputComponent,
    CustomSelectComponent,
    DatePipe,
    LoadingIndicatorComponent,
    TicketConversationComponent,
  ],
  templateUrl: './community-tickets.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityTicketsComponent {
  readonly admin = input(false);
  readonly target = input('');
  readonly create = input(0);
  protected readonly previous = LucideChevronLeft;
  protected readonly next = LucideChevronRight;
  protected readonly tones = ticketTones;
  protected readonly label = ticketLabel;
  protected readonly filters = computed(() => [
    { value: 'all', label: 'Alle Tickets' },
    ...(this.admin()
      ? [
          { value: 'todo', label: 'Zu bearbeiten' },
          { value: 'mine', label: 'Meine Fälle' },
          { value: 'waiting', label: 'Rückfrage' },
        ]
      : [{ value: 'active', label: 'Aktiv' }]),
    { value: 'solved', label: 'Gelöst' },
  ]);
  protected readonly query = signal('');
  protected readonly filter = signal('all');
  protected readonly list = new CommunityList<SupportTicket>(
    'ticket_list',
    computed(() => ({ admin: this.admin(), query: this.query().trim(), filter: this.filter() })),
  );
  protected readonly creating = signal(false);
  private readonly viewport =
    typeof matchMedia === 'function' ? matchMedia('(max-width: 1023px)') : null;
  protected readonly compact = signal(this.viewport?.matches ?? false);
  private readonly selected = signal<number | null>(null);
  protected readonly current = computed(
    () => this.selected() ?? (this.compact() ? null : (this.list.items()[0]?.id ?? null)),
  );

  constructor() {
    const resize = () => this.compact.set(this.viewport?.matches ?? false);
    this.viewport?.addEventListener('change', resize);
    inject(DestroyRef).onDestroy(() => this.viewport?.removeEventListener('change', resize));
    effect(() => {
      const target = Number(this.target());
      this.admin();
      this.selected.set(Number.isSafeInteger(target) && target > 0 ? target : null);
    });
    effect(() => {
      const create = this.create();
      if (create > 0 && !this.admin()) this.creating.set(true);
    });
    effect(() => {
      const first = this.list.items()[0];
      if (first && !this.compact() && !untracked(this.selected)) this.selected.set(first.id);
    });
  }

  protected select(id: number | null) {
    this.selected.set(id);
  }

  protected created(id: number) {
    this.creating.set(false);
    this.filter.set('all');
    this.query.set('');
    this.list.offset.set(0);
    this.select(id);
    this.list.refresh();
  }
  protected read(id: number) {
    this.list.page.update((page) => ({
      ...page,
      items: page.items.map((t) => (t.id === id ? { ...t, unread: false } : t)),
    }));
  }
}
