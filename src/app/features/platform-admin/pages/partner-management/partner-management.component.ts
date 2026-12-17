import { TableSortHeaderComponent } from '../../../../shared/components/table-sort-header/table-sort-header.component';
import { AdminTableLayout } from '../../models/admin-table-layout';
import type { TableSortState } from '../../../../core/models/table-preferences.models';
import { tablePageRows } from '../../../../shared/components/table-pager/table-page';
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
import { CustomCheckboxComponent } from '../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { ActivatedRoute } from '@angular/router';
import { LucideTag, LucidePlus } from '@lucide/angular';
import {
  commissionStates,
  purchaseMonth,
  referralCSV,
  settlement,
  type Partner,
  type Promotion,
} from '../../models/partner-report';

@Component({
  selector: 'app-partner-management',
  templateUrl: './partner-management.component.html',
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
    TableSortHeaderComponent,
    PageHeaderComponent,
    CustomCheckboxComponent,
  ],
  providers: [PartnerManagementService],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PartnerManagementComponent {
  readonly service = inject(PartnerManagementService);
  private readonly dialogs = inject(ConfirmDialogService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  readonly icon = LucideTag;
  readonly plus = LucidePlus;
  readonly money = money;
  readonly states = commissionStates;
  readonly tabs = ['Partner', 'Rabattcodes', 'Empfehlungen', 'Auszahlungen'];
  readonly tab = signal(this.route.snapshot.queryParamMap.has('partner') ? 2 : 0);
  readonly query = signal('');
  readonly page = signal(1);
  readonly partnerFilter = signal<number | null>(
    Number(this.route.snapshot.queryParamMap.get('partner')) || 0,
  );
  readonly month = signal<string | null>('');
  readonly partnerOptions = computed(() => [
    { label: 'Alle Partner', value: 0 },
    ...(this.service.report()?.partners ?? []).map((p) => ({ label: p.name, value: p.id })),
  ]);
  readonly months = computed(() => [
    { label: 'Alle Monate', value: '' },
    ...[...new Set(this.service.report()?.commissions.map((c) => purchaseMonth(c.paid_at)))].map(
      (value) => ({ value, label: value.split('-').reverse().join('.') }),
    ),
  ]);
  readonly report = computed(() => {
    const r = this.service.report();
    if (!r) return null;
    const matches = (...terms: string[]) =>
      terms.join(' ').toLowerCase().includes(this.query().toLowerCase().trim());
    const byId = new Map(r.partners.map((p) => [p.id, p]));
    const codes = new Map(r.codes.map((c) => [c.stripe_code_id, c]));
    const partnerName = (id: number | null) => (id ? (byId.get(id)?.name ?? '–') : 'Allgemein');
    const filter = (id: number | null) => !this.partnerFilter() || id === this.partnerFilter();
    return {
      partners: r.partners
        .filter((p) =>
          matches(
            p.name,
            p.handle,
            ...r.codes.filter((c) => c.partner_id === p.id).map((c) => c.code),
          ),
        )
        .map((p) => {
          const rows = r.commissions.filter((c) => c.partner_id === p.id);
          return {
            ...p,
            ...settlement(rows),
            count: rows.filter(
              (c) => c.first_order && !['refunded', 'correction'].includes(c.state),
            ).length,
            waiting: rows
              .filter((c) => c.state === 'waiting')
              .reduce((n, c) => n + c.reward_cents, 0),
          };
        }),
      codes: r.codes
        .filter((c) => filter(c.partner_id) && matches(c.code, partnerName(c.partner_id)))
        .map((c) => ({
          ...c,
          partner: partnerName(c.partner_id),
          expired: !!c.expires_at && Date.parse(c.expires_at) <= Date.now(),
        })),
      commissions: r.commissions
        .filter(
          (c) =>
            filter(c.partner_id) && (!this.month() || this.month() === purchaseMonth(c.paid_at)),
        )
        .map((c) => ({
          ...c,
          partner: partnerName(c.partner_id),
          code: codes.get(c.stripe_code_id)?.code ?? '–',
        }))
        .filter((c) => matches(c.partner, c.code, commissionStates[c.state])),
      payouts: r.payouts
        .filter((p) => filter(p.partner_id) && matches(partnerName(p.partner_id)))
        .map((p) => ({ ...p, partner: partnerName(p.partner_id) })),
    };
  });
  readonly count = computed(() => {
    const r = this.report();
    return r
      ? [r.partners.length, r.codes.length, r.commissions.length, r.payouts.length][this.tab()]
      : 0;
  });

  readonly layout = new AdminTableLayout(
    () =>
      (['admin_partners', 'admin_codes', 'admin_referrals', 'admin_payouts'] as const)[this.tab()],
  );
  readonly viewModified = computed(
    () => this.layout.modified() || !!(this.query() || this.partnerFilter() || this.month()),
  );
  readonly pageSize = 10;
  readonly partners = computed(() =>
    tablePageRows(
      this.layout.sorted(this.report()?.partners ?? [], {
        name: (p) => p.name,
        count: (p) => p.count,
        reward: (p) => p.reward_cents,
        days: (p) => p.hold_days,
        amount: (p) => p.amount,
      }),
      this.page(),
      this.pageSize,
    ),
  );
  readonly codes = computed(() =>
    tablePageRows(
      this.layout.sorted(this.report()?.codes ?? [], {
        code: (c) => c.code,
        partner: (c) => c.partner,
        plans: (c) => c.plan_keys.join(', '),
        expires: (c) => (c.expires_at ? Date.parse(c.expires_at) : null),
      }),
      this.page(),
      this.pageSize,
    ),
  );
  readonly commissions = computed(() =>
    tablePageRows(
      this.layout.sorted(this.report()?.commissions ?? [], {
        partner: (c) => c.partner,
        code: (c) => c.code,
        purchase: (c) => Date.parse(c.paid_at),
        reward: (c) => c.reward_cents,
        available: (c) => Date.parse(c.available_at),
        status: (c) => commissionStates[c.state],
      }),
      this.page(),
      this.pageSize,
    ),
  );
  readonly payouts = computed(() =>
    tablePageRows(
      this.layout.sorted(this.report()?.payouts ?? [], {
        paidAt: (p) => Date.parse(p.paid_at),
        partner: (p) => p.partner,
        receipts: (p) => p.receipt_ids.length,
        corrections: (p) => p.correction_ids.length,
        amount: (p) => p.paid_cents,
      }),
      this.page(),
      this.pageSize,
    ),
  );
  readonly edit = signal<'partner' | 'code' | 'terms' | null>(null);
  readonly current = signal<Partner | null>(null);
  readonly name = signal('');
  readonly handle = signal('');
  readonly reward = signal<number | null>(null);
  readonly days = signal<number | null>(14);
  readonly recurring = signal(false);
  readonly code = signal('');
  readonly percent = signal(true);
  readonly discount = signal<number | null>(10);
  readonly monthsOff = signal<number | null>(1);
  readonly limit = signal<number | null>(null);
  readonly until = signal<string | null>(null);
  readonly first = signal(true);
  readonly choices = computed(() =>
    plans.filter((p) => this.service.report()?.plans.includes(p.id)),
  );
  readonly selected = signal<string[]>([]);
  readonly codePartner = signal<number | null>(0);
  readonly assignments = computed(() => [
    { label: 'Allgemeiner Rabatt', value: 0 },
    ...this.partnerOptions().slice(1),
  ]);
  private request = '';
  readonly valid = computed(() => {
    const price = Math.min(
      ...this.choices()
        .filter((p) => this.selected().includes(p.id))
        .map((p) => p.price),
    );
    const whole = (v: number | null, min: number, max: number) =>
      v !== null && Number.isSafeInteger(v) && v >= min && v <= max;
    if (
      this.edit() === 'partner' &&
      (!this.name().trim() || !/^@?[a-zA-Z0-9._-]{1,50}$/.test(this.handle().trim()))
    )
      return false;
    if (
      this.edit() !== 'code' &&
      (!whole(this.days(), 0, 365) || !whole(Math.round((this.reward() ?? 0) * 100), 1, 1000000))
    )
      return false;
    if (this.edit() === 'terms')
      return (
        this.days() !== this.current()?.hold_days ||
        this.recurring() !== this.current()?.recurring ||
        Math.round((this.reward() ?? 0) * 100) !== this.current()?.reward_cents
      );
    return (
      /^[A-Za-z0-9-]{3,40}$/.test(this.code().trim()) &&
      this.selected().length > 0 &&
      whole(this.monthsOff(), 0, 36) &&
      (this.percent()
        ? whole(this.discount(), 1, 99)
        : whole(Math.round((this.discount() ?? 0) * 100), 1, price - 1)) &&
      (this.limit() === null || whole(this.limit(), 1, 10000000)) &&
      (!this.until() || Date.parse(this.until() + 'T23:59:59') > Date.now())
    );
  });
  constructor() {
    void this.service.reload();
  }

  onSort(sort: TableSortState) {
    this.layout.setSort(sort);
    this.page.set(1);
  }
  resetView() {
    this.layout.reset();
    this.switchTab(this.tab());
  }
  switchTab(tab: number, id = 0) {
    this.tab.set(tab);
    this.partnerFilter.set(id);
    this.query.set('');
    this.month.set('');
    this.page.set(1);
  }
  open(mode: 'partner' | 'code' | 'terms', p: Partner | null = null) {
    this.current.set(p);
    this.request = crypto.randomUUID();
    this.edit.set(mode);
    this.codePartner.set(p?.id || 0);
    this.name.set('');
    this.handle.set('');
    this.reward.set(p ? p.reward_cents / 100 : null);
    this.recurring.set(p?.recurring ?? false);
    this.days.set(p?.hold_days ?? 14);
    this.code.set('');
    this.first.set(true);
    this.percent.set(true);
    this.discount.set(10);
    this.monthsOff.set(1);
    this.limit.set(null);
    this.until.set(null);
    this.selected.set(
      this.choices()
        .filter((plan) => plan.id !== 'beta')
        .map((plan) => plan.id),
    );
  }
  togglePlan(id: string, on: boolean) {
    this.selected.update((ids) => (on ? [...ids, id] : ids.filter((k) => k !== id)));
  }
  async save() {
    if (!this.valid() || this.service.busy()) return;
    const terms = {
      reward: Math.round((this.reward() ?? 0) * 100),
      recurring: this.recurring(),
      days: this.days(),
    };
    const body =
      this.edit() === 'terms'
        ? { operation: 'terms', id: this.current()?.id, ...terms }
        : {
            operation: 'create',
            request: this.request,
            partnerId: this.codePartner() || null,
            partner:
              this.edit() === 'partner'
                ? {
                    ...terms,
                    name: this.name().trim(),
                    handle: this.handle().trim().replace(/^@/, '').toLowerCase(),
                  }
                : null,
            code: this.code().trim().toUpperCase(),
            months: this.monthsOff(),
            percent: this.percent() ? this.discount() : null,
            cents: this.percent() ? null : Math.round((this.discount() ?? 0) * 100),
            limit: this.limit(),
            expires: this.until() ? new Date(this.until() + 'T23:59:59').toISOString() : null,
            newOnly: this.first(),
            plans: this.selected(),
          };
    if (
      await this.service.save(
        body,
        this.edit() === 'terms'
          ? 'Konditionen für neue Empfehlungen gespeichert'
          : 'Rabattcode angelegt',
      )
    ) {
      this.edit.set(null);
      this.switchTab(body.operation === 'terms' ? 0 : 1);
    }
  }
  async toggle(c: Promotion) {
    const action = c.active ? 'deaktivieren' : 'aktivieren';
    if (
      await this.dialogs.frage({
        titel: c.code + ' ' + action + '?',
        text: c.active
          ? 'Der Code gilt danach nicht mehr für neue Buchungen.'
          : 'Der Code kann erneut eingelöst werden.',
        bestaetigenText: c.active ? 'Deaktivieren' : 'Aktivieren',
      })
    )
      await this.service.save(
        { operation: 'toggle', id: c.id, active: !c.active },
        'Rabattcode aktualisiert',
      );
  }
  async pay(p: Partner & { amount: number; items: number[] }) {
    if (
      p.amount <= 0 ||
      !(await this.dialogs.frage({
        titel: 'Auszahlung bestätigen?',
        text: 'Hast du ' + money(p.amount) + ' bereits an ' + p.name + ' überwiesen?',
        bestaetigenText: 'Als ausgezahlt markieren',
      }))
    )
      return;
    await this.service.save(
      {
        operation: 'payout',
        request: crypto.randomUUID(),
        id: p.id,
        amount: p.amount,
        items: p.items,
      },
      'Auszahlung erfasst',
    );
  }
  async copy(code: string) {
    try {
      await navigator.clipboard.writeText(location.origin + '/r/' + code);
      this.toast.success('Empfehlungslink kopiert');
    } catch {
      this.toast.error('Link konnte nicht kopiert werden.');
    }
  }
  exportCSV() {
    const r = this.service.report(),
      rows = this.report()?.commissions;
    if (!r || !rows?.length) return;
    const url = URL.createObjectURL(
      new Blob(['\ufeff', referralCSV(rows, r)], { type: 'text/csv;charset=utf-8' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Flipbase-Empfehlungen-' + (this.month() || 'Gesamt') + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
}
