import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { PartnerManagementService } from '../../services/partner-management.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';
import { NumberInputComponent } from '../../../../shared/components/number-input/number-input.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { DatePickerComponent } from '../../../../shared/components/date-picker/date-picker.component';
import { FormFieldComponent } from '../../../../shared/components/form-field/form-field.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { DataTableComponent } from '../../../../shared/components/data-table/data-table.component';
import { PageHeaderComponent } from '../../../../shared/components/page-header/page-header.component';
import { ConfirmDialogService } from '../../../../shared/components/confirm-dialog/confirm-dialog.service';
import { money, plans } from '../../../subscriptions/models/subscription-plans';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { LucideUsers, LucideGift, LucideTag, LucideClipboardList } from '@lucide/angular';
import { BetaApplicationsComponent } from '../beta-applications/beta-applications.component';
import { BetaDurationDialogComponent } from '../../components/beta-duration-dialog/beta-duration-dialog.component';
import { BetaApplicationService } from '../../services/beta-application.service';
import { PlatformUserService } from '../../services/platform-user.service';
import { BetaLifecycleClockService } from '../../services/beta-lifecycle-clock.service';
import type { PlatformUser } from '../../models/platform-user.model';
import { customerProfile, type Customer } from '../../models/customer-directory';
import { ToastService } from '../../../../shared/components/toast/toast.service';

@Component({
  selector: 'app-customer-panel',
  templateUrl: './customer-panel.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    ButtonComponent,
    TextFieldComponent,
    NumberInputComponent,
    ModalShellComponent,
    DatePickerComponent,
    FormFieldComponent,
    CustomSelectComponent,
    DataTableComponent,
    PageHeaderComponent,
    BadgeComponent,
    DecimalPipe,
    NgTemplateOutlet,
    BetaApplicationsComponent,
    BetaDurationDialogComponent,
  ],
  providers: [PartnerManagementService],
})
export class CustomerPanelComponent {
  readonly service = inject(PartnerManagementService);
  private readonly directory = inject(PlatformUserService);
  private readonly route = inject(ActivatedRoute);
  private readonly beta = inject(BetaApplicationService);
  private readonly clock = inject(BetaLifecycleClockService);
  private readonly confirm = inject(ConfirmDialogService);
  private readonly toast = inject(ToastService);
  readonly users = signal<readonly PlatformUser[]>([]);
  readonly icon = LucideUsers;
  readonly tag = LucideTag;
  readonly gift = LucideGift;
  readonly log = LucideClipboardList;
  readonly money = money;
  readonly groups = ['Abonnenten', 'Kostenlose Beta', 'Bewerbungen', 'Ohne Abo'];
  readonly group = signal(this.route.snapshot.data['applications'] ? 2 : 0);
  readonly query = signal('');
  readonly filter = signal<string | null>('');
  readonly tier = signal<string | null>('');
  readonly page = signal(1);
  readonly focus = signal('');
  readonly mobile = signal(false);
  readonly tab = signal(0);
  readonly dialog = signal<'grant' | 'note' | 'log' | 'beta' | null>(null);
  readonly quantity = signal<number | null>(1);
  readonly kind = signal<'cloud' | 'credits' | 'note'>('cloud');
  readonly note = signal('');
  readonly end = signal<string | null>(null);
  readonly sort = signal<string | null>('');

  readonly tiers = [
    { value: '', label: 'Alle Tarife' },
    ...plans.map((p) => ({ value: p.id, label: p.name })),
  ];
  private request = '';
  private readonly target = signal('');
  private readonly currentMinute = computed(() => Math.floor(this.clock.now() / 60000) * 60000);
  readonly all = computed(() => {
    const report = this.service.report();
    if (!report) return [];
    this.currentMinute();
    const now = Date.now();
    return this.users().map((u) => customerProfile(u, report, now));
  });
  readonly members = computed(() => this.all().filter((p) => p.group === this.group()));
  readonly statuses = computed(() => [
    { value: '', label: 'Alle Status' },
    ...[...new Set(this.members().map((p) => p.status))].map((value) => ({ value, label: value })),
  ]);
  readonly filtered = computed(() => {
    const rows = this.members().filter(
      (p) =>
        p.search.includes(this.query().toLowerCase().trim()) &&
        (!this.tier() || p.member?.plan === this.tier()) &&
        (!this.filter() || p.status === this.filter()),
    );
    return this.sort()
      ? rows.sort(
          (a, b) =>
            a.user.fullName.localeCompare(b.user.fullName, 'de') * (this.sort() === 'az' ? 1 : -1),
        )
      : rows;
  });
  readonly visible = computed(() => this.filtered().slice((this.page() - 1) * 7, this.page() * 7));
  readonly selected = computed<Customer | undefined>(
    () => this.visible().find((p) => p.id === this.focus()) ?? this.visible()[0],
  );
  readonly canGrant = computed(() => {
    const p = this.selected(),
      amount = this.quantity(),
      end = this.end();
    if (this.service.busy() || !p || this.target() !== p.id) return false;
    if (this.kind() === 'note') return !!this.note().trim();
    return (
      amount !== null &&
      Number.isSafeInteger(amount) &&
      amount > 0 &&
      amount <= 2147483647 &&
      (this.kind() === 'credits' ||
        (p.canGiveCloud &&
          amount <= 99999 &&
          (!end || Date.parse(end + 'T23:59:59') > this.clock.now())))
    );
  });
  constructor() {
    void this.load(true);
  }
  async load(initial = false) {
    try {
      const [users] = await Promise.all([this.directory.list(), this.service.reload()]);
      this.users.set(users);
      if (initial) {
        const id = this.route.snapshot.paramMap.get('account');
        if (id) this.jump(id);
      }
    } catch {
      this.service.error.set('Die Kundenliste konnte nicht geladen werden.');
    }
  }
  choose(i: number) {
    this.group.set(i);
    this.query.set('');
    this.filter.set('');
    this.tier.set('');
    this.sort.set('');
    this.reset();
  }
  reset() {
    this.page.set(1);
    this.focus.set('');
    this.tab.set(0);
  }
  show(id: string) {
    this.focus.set(id);
    this.tab.set(0);
    this.mobile.set(
      matchMedia('(max-width: 1100px), (pointer:coarse) and (max-width:1280px)').matches,
    );
  }
  jump(id: string) {
    const p = this.all().find((c) => c.id === id);
    if (!p) return;
    this.dialog.set(null);
    this.choose(p.group);
    this.page.set(1 + Math.floor(this.filtered().indexOf(p) / 7));
    this.show(id);
  }
  customerName(id: string) {
    return this.users().find((u) => u.userId === id)?.fullName ?? 'Unbekannt';
  }
  open(p: Customer, mode: 'grant' | 'note') {
    this.target.set(p.id);
    this.request = crypto.randomUUID();
    this.note.set('');
    this.end.set(null);
    this.changeKind(mode === 'note' ? 'note' : p.canGiveCloud ? 'cloud' : 'credits');
    this.dialog.set(mode);
  }
  changeKind(kind: 'cloud' | 'credits' | 'note') {
    this.kind.set(kind);
    this.quantity.set(kind === 'note' ? 0 : kind === 'credits' ? 100 : 1);
  }
  async grant(p: Customer) {
    if (!this.canGrant()) return;
    const kind = this.kind(),
      amount = this.quantity(),
      date = this.end();
    const payload = {
      operation: 'grant',
      account: p.id,
      request: this.request,
      kind,
      quantity: amount,
      note: this.note().trim(),
      expires: kind === 'cloud' && date ? new Date(date + 'T23:59:59').toISOString() : null,
    };
    if (
      kind !== 'note' &&
      !(await this.confirm.frage({
        titel: 'Vergabe bestätigen?',
        text:
          p.user.fullName +
          ' (' +
          p.user.email +
          ') erhält ' +
          amount +
          (kind === 'credits'
            ? ' KI-Credits.'
            : (amount === 1 ? ' Gratis-Cloud-Konto' : ' Gratis-Cloud-Konten') +
              (date ? ' bis ' + date.split('-').reverse().join('.') : ' bis zum Abo-Ende') +
              '.'),
        bestaetigenText: 'Vergeben',
      }))
    )
      return;
    if (this.target() !== p.id || this.request !== payload.request) return;
    if (
      await this.service.save(payload, kind === 'note' ? 'Notiz gespeichert' : 'Extra vergeben')
    ) {
      this.dialog.set(null);
      this.tab.set(kind === 'note' ? 2 : 0);
    }
  }
  async betaAction(p: Customer, action: 'resend' | 'withdraw' | 'extend' | 'end', days = 0) {
    const id = p.user.applicationId;
    if (!id || p.group !== 1 || this.service.busy()) return;
    if (
      (action === 'withdraw' || action === 'end') &&
      !(await this.confirm.frage({
        titel: action === 'end' ? 'Kostenlose Beta beenden?' : 'Einladung zurückziehen?',
        text:
          action === 'end'
            ? 'Der kostenlose Zugang endet sofort.'
            : 'Die Bewerbung und das noch nicht registrierte Konto werden gelöscht.',
        bestaetigenText: action === 'end' ? 'Beta beenden' : 'Zurückziehen und löschen',
        gefahr: true,
      }))
    )
      return;
    this.service.busy.set(true);
    try {
      if (action === 'resend') await this.beta.resendInvitation(id);
      else if (action === 'withdraw') await this.beta.withdraw(id);
      else await this.beta.changeDuration(id, action, days);
      this.dialog.set(null);
      this.mobile.set(false);
      this.users.set(await this.directory.list());
      this.reset();
      this.toast.success('Beta-Zugang aktualisiert');
    } catch {
      this.toast.error('Änderung nicht möglich.');
    } finally {
      this.service.busy.set(false);
    }
  }
}
