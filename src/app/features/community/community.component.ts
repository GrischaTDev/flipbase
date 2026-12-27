import { communityLinks } from '../../core/config/community-navigation';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  LucideHeadset,
  LucideFlag,
  LucideLockKeyhole,
  LucideCircleHelp,
  LucidePlus,
  LucideShieldCheck,
} from '@lucide/angular';
import { AuthService } from '../../core/services/auth.service';
import { PreparedReadService } from '../../core/services/prepared-read.service';
import { PageLayoutService } from '../../core/services/page-layout.service';
import { ButtonComponent } from '../../shared/components/button/button.component';
import { CardComponent } from '../../shared/components/card/card.component';
import { ModalShellComponent } from '../../shared/components/modal-shell/modal-shell.component';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import {
  RouteTabsComponent,
  type RouteTab,
} from '../../shared/components/route-tabs/route-tabs.component';
import { TextFieldComponent } from '../../shared/components/text-field/text-field.component';
import { ToastService } from '../../shared/components/toast/toast.service';
import { CommunityChatComponent } from './chat/community-chat.component';
import { CommunityModerationComponent } from './chat/community-moderation.component';
import { CommunityApiService, type CommunityOverview } from './community-api.service';
import { communityReadKey } from './community-page-reads';
import { validateCommunityName } from './community-profile';
import { CommunityFeedbackComponent } from './feedback/community-feedback.component';
import { FeedbackSupportDeskComponent } from './feedback/feedback-support-desk.component';
import { CommunityTicketsComponent } from './tickets/community-tickets.component';

@Component({
  selector: 'app-community',
  imports: [
    CommunityChatComponent,
    CommunityModerationComponent,
    CommunityFeedbackComponent,
    FeedbackSupportDeskComponent,
    CommunityTicketsComponent,
    ButtonComponent,
    CardComponent,
    ModalShellComponent,
    PageHeaderComponent,
    RouteTabsComponent,
    TextFieldComponent,
    ReactiveFormsModule,
  ],
  templateUrl: './community.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-h-0 min-w-0 flex-1 flex-col gap-3 text-fb-text-primary',
  },
})
export class CommunityComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  protected readonly account = computed(() => this.auth.currentUser()?.id);
  private readonly api = inject(CommunityApiService);
  private readonly prepared = inject(PreparedReadService);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  private readonly params = toSignal(this.route.paramMap, { requireSync: true });
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  private sequence = 0;
  protected readonly admin = this.route.snapshot.data['admin'] === true;
  protected readonly accountOnly = this.route.snapshot.data['accountOnly'] === true;
  private readonly base = this.admin
    ? this.accountOnly
      ? '/team/community'
      : '/admin/community'
    : this.accountOnly
      ? '/support'
      : '/community';
  protected readonly plus = LucidePlus;
  protected readonly teamIcon = LucideShieldCheck;
  private readonly narrow =
    typeof matchMedia === 'function' ? matchMedia('(max-width: 550px)') : null;
  protected readonly compact = signal(this.narrow?.matches ?? false);
  protected readonly state = signal<CommunityOverview | null>(null);
  protected readonly failed = signal(false);
  protected readonly target = computed(() =>
    this.admin && this.params().get('area') !== this.area()
      ? ''
      : (this.query().get('target') ?? ''),
  );
  protected readonly direct = computed(() => this.query().get('direct') === '1');
  protected readonly messageId = computed(() => {
    const id = Number(this.query().get('message'));
    return Number.isSafeInteger(id) && id > 0 ? id : undefined;
  });
  private readonly chat = viewChild(CommunityChatComponent);
  private readonly tickets = viewChild(CommunityTicketsComponent);
  protected readonly supportPage = computed(
    () => !this.admin && !this.accountOnly && this.params().get('area') === 'tickets',
  );
  private readonly menuItems = computed<readonly RouteTab[]>(() => {
    const [chat, feedback] = communityLinks(this.base);
    const tickets = {
      id: 'tickets',
      label: this.admin ? 'Tickets' : 'Privater Support',
      path: this.base + '/tickets',
      icon: this.admin ? LucideHeadset : LucideLockKeyhole,
      count: this.supportPage() ? undefined : this.state()?.tickets || undefined,
    };
    const reports = {
      id: 'reports',
      label: 'Meldungen',
      path: this.base + '/reports',
      icon: LucideFlag,
      count: this.state()?.reports || undefined,
    };
    const permissions = this.state()?.permissions ?? [];
    return this.admin
      ? [
          ...(permissions.includes('tickets') ? [tickets] : []),
          ...(permissions.includes('moderate') || permissions.includes('private_reports')
            ? [reports]
            : []),
          ...(permissions.includes('feedback') ? [feedback] : []),
          ...(permissions.includes('moderate') ? [chat] : []),
        ]
      : this.accountOnly
        ? [chat, feedback, tickets]
        : this.supportPage()
          ? [{ ...tickets, label: 'Hilfe & Kontakt', icon: LucideCircleHelp }]
          : [chat, feedback];
  });
  protected readonly tabs = computed(() =>
    this.compact()
      ? this.menuItems().map((tab) => ({ ...tab, icon: undefined }))
      : this.menuItems(),
  );
  protected readonly area = computed(() => {
    const id = this.params().get('area');
    return (
      this.menuItems().find((tab) => tab.id === id)?.id ??
      (this.admin
        ? this.menuItems()[0]?.id
        : this.accountOnly && !this.state()?.paid
          ? 'tickets'
          : 'chat')
    );
  });
  protected readonly create = linkedSignal({ source: this.area, computation: () => 0 });
  protected readonly editing = linkedSignal({ source: this.area, computation: () => false });
  protected readonly busy = signal(false);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', validateCommunityName],
  });

  constructor() {
    const resize = () => this.compact.set(this.narrow?.matches ?? false);
    this.narrow?.addEventListener('change', resize);
    this.destroy.onDestroy(() => this.narrow?.removeEventListener('change', resize));
    const layout = inject(PageLayoutService);
    if (!this.admin && !this.accountOnly) {
      const details = computed(() => this.chat()?.sidebar() ?? this.tickets()?.sidebar());
      effect(() =>
        layout.sectionMenu.set({
          title: this.supportPage() ? 'Support' : 'Community',
          label: this.supportPage() ? 'Support' : 'Community',
          items: this.menuItems,
          activeId: this.area,
          details,
        }),
      );
      this.destroy.onDestroy(() => layout.sectionMenu.set(null));
    }
    layout.setViewportLocked(true);
    this.destroy.onDestroy(() => layout.setViewportLocked(false));
    effect(() => {
      const id = this.account();
      this.state.set(null);
      this.form.reset();
      this.editing.set(false);
      if (!id) this.sequence++;
    });
    effect(() => {
      this.api.revision();
      if (this.account() && !this.supportPage()) untracked(() => void this.reload());
    });
    const chatActive = computed(
      () => this.area() === 'chat' && !!this.state()?.paid && !!this.state()?.profile,
    );
    effect((cleanup) => {
      if (chatActive()) cleanup(this.api.watch('community:chat:general'));
    });
    effect((cleanup) => {
      if (this.area() === 'feedback' || this.area() === 'chat')
        cleanup(this.api.watch('community:feedback:board'));
    });
    const timer = setInterval(() => {
      if (!document.hidden && !this.supportPage()) void this.reload();
    }, 60000);
    this.destroy.onDestroy(() => clearInterval(timer));
  }

  protected async reload() {
    const seq = ++this.sequence;
    const payload = { admin: this.admin };
    const key = communityReadKey('overview', payload);
    const prepared = this.prepared.take<CommunityOverview>(key);
    if (prepared) {
      this.show(prepared.value);
      return;
    }
    try {
      const next = await this.prepared.read(key, () =>
        this.api.request<CommunityOverview>('overview', payload),
      );
      if (!this.destroy.destroyed && seq === this.sequence) this.show(next);
    } catch {
      if (seq === this.sequence && !this.destroy.destroyed) {
        if (this.admin) this.state.set(null);
        this.failed.set(true);
      }
    }
  }
  private show(next: CommunityOverview) {
    const permissions = this.state()?.permissions;
    const changed = !!this.state() && permissions?.join() !== next.permissions?.join();
    if (this.admin && (!next.staff || changed)) {
      this.state.set(null);
      void this.router.navigateByUrl('/team');
      return;
    }
    this.api.profile.set(next.profile);
    this.state.set(next);
    this.failed.set(false);
  }
  protected openChat(peer: string | null) {
    void this.router.navigate([this.base, 'chat'], {
      queryParams: peer ? { target: peer, direct: 1 } : {},
    });
  }
  protected go(area: string, target?: number) {
    if (this.admin && !this.menuItems().some((tab) => tab.id === area)) {
      void this.router.navigate(['/support', area], { queryParams: { target } });
      return;
    }
    void this.router.navigate([this.base, area], { queryParams: { target } });
  }
  protected start() {
    if (this.area() === 'chat' || (this.area() === 'feedback' && !this.state()?.profile)) {
      this.editing.set(true);
    } else this.create.update((v) => v + 1);
  }
  protected async register() {
    if (this.form.invalid || this.busy()) return;
    this.busy.set(true);
    try {
      const profile = await this.api.createProfile(this.form.controls.name.value);
      if (this.destroy.destroyed) return;
      this.sequence++;
      this.api.profile.set(profile);
      this.state.update((previous) => (previous ? { ...previous, profile } : null));
      if (this.editing() && this.area() === 'feedback') this.create.update((v) => v + 1);
      this.editing.set(false);
    } catch (error) {
      this.toast.error(
        error instanceof Error ? error.message : 'Das Profil konnte nicht gespeichert werden.',
      );
    } finally {
      this.busy.set(false);
    }
  }
}
