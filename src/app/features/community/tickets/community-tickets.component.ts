import { PageLayoutService } from '../../../core/services/page-layout.service';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  computed,
  inject,
  input,
  output,
  type TemplateRef,
  viewChild,
  signal,
  untracked,
} from '@angular/core';
import {
  LucideChevronLeft,
  LucideChevronRight,
  LucideHeadset,
  LucidePlus,
  LucideDynamicIcon,
  LucideChevronDown,
} from '@lucide/angular';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomSearchInputComponent } from '../../../shared/components/custom-search-input/custom-search-input.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { LoadingIndicatorComponent } from '../../../shared/components/loading-indicator/loading-indicator.component';
import type { SupportTicket } from '../community-contracts';
import { SupportFaqListComponent } from '../faq/support-faq-list.component';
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
    class: 'relative flex min-h-0 min-w-0 flex-1 text-body text-fb-text-primary',
  },
  imports: [
    BadgeComponent,
    ButtonComponent,
    CreateTicketDialogComponent,
    CustomSearchInputComponent,
    CustomSelectComponent,
    DatePipe,
    LucideDynamicIcon,
    NgTemplateOutlet,
    LoadingIndicatorComponent,
    SupportFaqListComponent,
    TicketConversationComponent,
  ],
  templateUrl: './community-tickets.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommunityTicketsComponent {
  protected readonly newDesign = inject(PageLayoutService).newDesign;
  readonly sidebar = viewChild<TemplateRef<unknown>>('sidebar');
  readonly ticketSelected = output<number | undefined>();
  protected readonly helpIcon = LucideHeadset;
  protected readonly plusIcon = LucidePlus;
  protected readonly expandIcon = LucideChevronDown;
  readonly admin = input(false);
  readonly target = input('');
  readonly messageId = input<number>();
  readonly create = input(0);
  protected readonly previous = LucideChevronLeft;
  protected readonly next = LucideChevronRight;
  protected ticketTone(ticket: SupportTicket) {
    return ticketTones[ticket.status];
  }
  protected readonly label = ticketLabel;
  protected readonly helpPage = computed(() => this.newDesign() && !this.admin());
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
  protected readonly openTickets = computed(() =>
    this.list.items().filter((ticket) => ticket.status !== 'solved'),
  );
  protected readonly solvedTickets = computed(() =>
    this.list.items().filter((ticket) => ticket.status === 'solved'),
  );
  protected readonly creating = signal(false);
  private readonly viewport =
    typeof matchMedia === 'function' ? matchMedia('(max-width: 1023px)') : null;
  protected readonly compact = signal(this.viewport?.matches ?? false);
  private readonly selected = signal<number | null>(null);
  protected readonly current = computed(
    () =>
      this.selected() ??
      (this.helpPage() || this.compact() ? null : (this.list.items()[0]?.id ?? null)),
  );

  constructor() {
    const resize = () => this.compact.set(this.viewport?.matches ?? false);
    this.viewport?.addEventListener('change', resize);
    inject(DestroyRef).onDestroy(() => this.viewport?.removeEventListener('change', resize));
    effect(() => {
      const target = Number(this.target());
      this.messageId();
      this.admin();
      // Beim Designwechsel nur das per URL gewählte Ticket übernehmen, nicht die erste Tabellenzeile.
      this.helpPage();
      this.selected.set(Number.isSafeInteger(target) && target > 0 ? target : null);
    });
    effect(() => {
      const create = this.create();
      if (create > 0 && !this.admin()) this.creating.set(true);
    });
    effect(() => {
      const first = this.list.items()[0];
      if (!this.helpPage() && first && !this.compact() && !untracked(this.selected))
        this.selected.set(first.id);
    });
  }

  protected select(id: number | null) {
    this.selected.set(id);
    if (!this.admin()) this.ticketSelected.emit(id ?? undefined);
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
