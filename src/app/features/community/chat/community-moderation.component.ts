import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { LucideArrowLeft, LucideRotateCcw, LucideShieldCheck } from '@lucide/angular';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomSearchInputComponent } from '../../../shared/components/custom-search-input/custom-search-input.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { CommunityApiService } from '../community-api.service';
import { type ChatDecisionMode, ChatDecisionComponent } from './chat-decision.component';
import { ChatMessageComponent } from './chat-message.component';
import {
  type ReportReview,
  type ReportsPage,
  decisionLabels,
  errorText,
  reportStatuses,
} from './community-chat.models';

@Component({
  selector: 'app-community-moderation',
  templateUrl: './community-moderation.component.html',
  imports: [
    BadgeComponent,
    ButtonComponent,
    ChatDecisionComponent,
    ChatMessageComponent,
    CustomSearchInputComponent,
    CustomSelectComponent,
    DatePipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-fb-border-subtle bg-fb-surface text-fb-text-primary shadow-xs',
  },
})
export class CommunityModerationComponent {
  readonly admin = input(false);
  readonly target = input('');
  private readonly api = inject(CommunityApiService);
  private readonly destroy = inject(DestroyRef);
  private listSeq = 0;
  private reviewSeq = 0;
  private marked = 0;
  private before?: number;
  private historyBefore?: number;
  protected readonly icons = {
    back: LucideArrowLeft,
    history: LucideRotateCcw,
    shield: LucideShieldCheck,
  };
  protected readonly statuses = reportStatuses;
  protected readonly decisions = decisionLabels;
  protected readonly filters = [
    { value: '', label: 'Alle Meldungen' },
    ...Object.entries(reportStatuses).map(([value, label]) => ({ value, label })),
  ];
  protected readonly profileId = computed(() => this.api.profile()?.id);
  protected readonly status = signal<string | null>('');
  protected readonly query = signal('');
  protected readonly selected = signal<number | null>(null);
  protected readonly showDetail = signal(false);
  protected readonly mode = signal<ChatDecisionMode | null>(null);
  protected readonly list = signal<ReportsPage | null>(null);
  protected readonly loading = signal(false);
  protected readonly listError = signal('');
  protected readonly review = signal<ReportReview | null>(null);
  protected readonly reviewing = signal(false);
  protected readonly reviewError = signal('');
  protected readonly history = signal(false);
  protected readonly paged = signal(false);
  protected readonly historyPaged = signal(false);
  protected readonly visibleMessages = computed(() => {
    const review = this.review();
    if (!review) return [];
    // Auch die Ansicht selbst beschränkt private Fälle auf die freigegebene Einzelmeldung.
    return review.report.private ? [review.report.message] : review.messages;
  });

  constructor() {
    effect(() => {
      const target = this.target(),
        admin = this.admin();
      untracked(() => {
        if (!admin) {
          ++this.listSeq;
          ++this.reviewSeq;
          this.list.set(null);
          this.closeReview();
        } else if (/^\d+$/.test(target)) {
          this.open(Number(target));
        }
      });
    });
    effect((cleanup) => {
      const term = this.query();
      this.status();
      if (!this.admin()) return;
      untracked(() => {
        this.listSeq++;
        if (this.list()) this.closeReview();
      });
      const timer = setTimeout(() => void this.loadList(), term ? 180 : 0);
      cleanup(() => clearTimeout(timer));
    });
    effect(() => {
      this.api.revision();
      if (!this.admin()) return;
      untracked(() => {
        if (this.list()) void this.loadList(this.before, true);
        if (this.review() && !this.mode()) void this.loadReview(this.historyBefore);
      });
    });
  }

  protected async loadList(before?: number, keepSelection = false): Promise<void> {
    if (!this.admin()) return;
    const seq = ++this.listSeq;
    this.before = before;
    this.paged.set(!!before);
    this.loading.set(true);
    this.listError.set('');
    try {
      const page = await this.api.request<ReportsPage>('chat_reports', {
        beforeId: before,
        status: this.status(),
        query: this.query().trim(),
      });
      if (seq !== this.listSeq || this.destroy.destroyed) return;
      this.list.set(page);
      if (
        !keepSelection &&
        !this.selected() &&
        page.reports.length &&
        window.matchMedia('(min-width:768px)').matches
      )
        this.open(page.reports[0].id);
    } catch (error) {
      if (seq !== this.listSeq) return;
      this.listError.set(errorText(error));
      this.list.set(null);
      this.closeReview();
    } finally {
      if (seq === this.listSeq) this.loading.set(false);
    }
  }
  protected changePage(beforeId?: number): void {
    this.closeReview();
    void this.loadList(beforeId);
  }
  protected closeReview(): void {
    this.reviewSeq++;
    this.selected.set(null);
    this.review.set(null);
    this.reviewError.set('');
    this.reviewing.set(false);
    this.showDetail.set(false);
    this.mode.set(null);
  }
  protected open(id: number): void {
    this.selected.set(id);
    this.showDetail.set(true);
    this.history.set(false);
    this.review.set(null);
    this.mode.set(null);
    void this.loadReview();
  }
  protected toggleHistory(history: boolean): void {
    if (this.review()?.report.private) return;
    this.history.set(history);
    void this.loadReview();
  }
  protected async loadReview(beforeId?: number): Promise<void> {
    const id = this.selected();
    if (!id || !this.admin()) return;
    const seq = ++this.reviewSeq;
    this.historyBefore = beforeId;
    this.historyPaged.set(!!beforeId);
    this.reviewError.set('');
    this.reviewing.set(true);
    try {
      const details = await this.api.request<ReportReview>('chat_review', {
        id,
        history: this.history(),
        beforeId,
      });
      if (seq !== this.reviewSeq || this.destroy.destroyed) return;
      this.review.set(details);
      if (this.marked !== id) {
        this.marked = id;
        void this.api.markRead('reports', String(id)).catch(() => (this.marked = 0));
      }
    } catch (error) {
      if (seq !== this.reviewSeq) return;
      this.review.set(null);
      this.reviewError.set(errorText(error));
    } finally {
      if (seq === this.reviewSeq) this.reviewing.set(false);
    }
  }
  protected decided(): void {
    this.mode.set(null);
    this.history.set(false);
    void this.loadReview();
    void this.loadList(this.before, true);
  }
}
