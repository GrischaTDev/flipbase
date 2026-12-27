import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormArray, FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { LucideX } from '@lucide/angular';
import { AuthService } from '../../../../../../core/services/auth.service';
import { PreparedReadService } from '../../../../../../core/services/prepared-read.service';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { BadgeComponent } from '../../../../../../shared/components/badge/badge.component';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import { NumberInputComponent } from '../../../../../../shared/components/number-input/number-input.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { DataTableComponent } from '../../../../../../shared/components/data-table/data-table.component';
import {
  SegmentedTabsComponent,
  type SegmentedTab,
} from '../../../../../../shared/components/segmented-tabs/segmented-tabs.component';
import { tablePageRows } from '../../../../../../shared/components/table-pager/table-page';
import type { BadgeTone } from '../../../../../../shared/components/badge/badge.component';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { VintedNegotiationApiService } from '../../services/vinted-negotiation-api.service';
import { vintedPreparedReadKeys } from '../../../services/vinted-prepared-read-keys';
import {
  calculateNegotiationPrices,
  createDefaultNegotiationConfig,
  isNegotiationConfig,
  negotiationStateLabels,
  type NegotiationHistory,
  type NegotiationMessageEvent,
  type NegotiationMessageStep,
  type NegotiationSettings,
  type VintedNegotiationConfig,
} from '../../models/vinted-negotiation';
import {
  MessageTextCaret,
  negotiationMessagePlaceholders,
  placeholderLabel,
  showMessagePlaceholders,
  storeMessagePlaceholders,
  type MessagePlaceholder,
} from '../../models/message-placeholders';

export type NegotiationHistoryFilter = 'all' | 'sent' | 'failed';
const historyStates: Readonly<
  Record<
    NegotiationHistory['state'],
    { label: string; tone: BadgeTone; filter: NegotiationHistoryFilter | null }
  >
> = {
  queued: { label: 'Wartet', tone: 'info', filter: null },
  claimed: { label: 'Wartet', tone: 'info', filter: null },
  sending: { label: 'Wartet', tone: 'info', filter: null },
  sent: { label: 'Ausgeführt', tone: 'success', filter: 'sent' },
  failed: { label: 'Fehler', tone: 'critical', filter: 'failed' },
  outcome_unknown: { label: 'Unklar', tone: 'caution', filter: 'failed' },
  skipped: { label: 'Ausgelassen', tone: 'neutral', filter: null },
  cancelled: { label: 'Abgebrochen', tone: 'neutral', filter: null },
};

const numberControl = (amount: number | null) => new FormControl<number | null>(amount);
const textControl = (text = '') => new FormControl(text, { nonNullable: true });
function stepForm(step?: NegotiationMessageStep) {
  return new FormGroup({
    delaySeconds: numberControl(step?.delaySeconds ?? 0),
    templates: new FormArray(
      (step?.templates ?? ['']).map((text) =>
        textControl(showMessagePlaceholders(text, negotiationMessagePlaceholders)),
      ),
    ),
  });
}
function bandForm(band?: VintedNegotiationConfig['priceBands'][number]) {
  return new FormGroup({
    upTo: new FormControl<number | null>(band?.upToCents ? band.upToCents / 100 : null),
    discountType: new FormControl<'amount' | 'percentage'>(band?.discountType ?? 'amount', {
      nonNullable: true,
    }),
    discountValue: new FormControl<number | null>(band?.discountValue ?? 10),
  });
}
@Component({
  selector: 'app-vinted-negotiation',
  templateUrl: './vinted-negotiation.component.html',
  imports: [
    ReactiveFormsModule,
    DatePipe,
    CardComponent,
    ButtonComponent,
    BadgeComponent,
    TextFieldComponent,
    NumberInputComponent,
    CustomCheckboxComponent,
    CustomSelectComponent,
    DataTableComponent,
    SegmentedTabsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedNegotiationComponent {
  readonly store = inject(MarketplaceAccountStore);
  private readonly api = inject(VintedNegotiationApiService);
  private readonly preparedReads = inject(PreparedReadService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly errorToast = signal<number | null>(null);
  private readonly workspace = inject(WorkspaceService);
  readonly settings = signal<NegotiationSettings | null>(null);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly saved = signal(false);
  readonly removeIcon = LucideX;
  readonly placeholders = negotiationMessagePlaceholders;
  readonly placeholderLabel = placeholderLabel;
  private readonly caret = new MessageTextCaret<FormControl<string>>();
  readonly activeTab = signal<'prices' | 'messages' | 'history'>('prices');
  readonly selectedEvent = signal<NegotiationMessageEvent>('counter');
  readonly historyOptions = [
    { value: 'all', label: 'Alle' },
    { value: 'sent', label: 'Ausgeführt' },
    { value: 'failed', label: 'Fehler' },
  ] as const;
  readonly historyFilter = signal<NegotiationHistoryFilter>('all');
  readonly historyPage = signal(1);
  readonly historyPageSize = 10;
  readonly expandedEventId = signal<string | null>(null);
  readonly states = negotiationStateLabels;
  readonly actions = {
    accept: 'Annahme',
    decline: 'Ablehnung',
    counter: 'Gegenangebot',
    send_offer: 'Angebot',
    message: 'Nachricht',
  };
  readonly discountUnitOptions = [
    { value: 'percentage', label: '%' },
    { value: 'amount', label: '€' },
  ];
  readonly orderOptions = [
    { value: 'offer_first', label: 'Angebot zuerst' },
    { value: 'message_first', label: 'Nachricht zuerst' },
  ];
  readonly delayOptions = [
    { value: '0', label: 'Sofort' },
    { value: '30', label: '30 Sekunden' },
    { value: '60', label: '1 Minute' },
    { value: '120', label: '2 Minuten' },
    { value: '300', label: '5 Minuten' },
    { value: 'custom', label: 'Eigene Wartezeit' },
  ];
  private readonly customDelay = signal(false);
  readonly delayUnitOptions = [
    { value: 'seconds', label: 'Sekunden' },
    { value: 'minutes', label: 'Minuten' },
  ];
  private readonly delayUnits = signal(new Map<FormControl<number | null>, string>());
  delayUnit(control: FormControl<number | null>) {
    return this.delayUnits().get(control) ?? 'seconds';
  }
  delayAmount(control: FormControl<number | null>) {
    const seconds = control.value;
    return seconds === null ? null : seconds / (this.delayUnit(control) === 'minutes' ? 60 : 1);
  }
  chooseDelayUnit(control: FormControl<number | null>, unit: string | null) {
    if (unit !== 'seconds' && unit !== 'minutes') return;
    this.delayUnits.update((units) => new Map(units).set(control, unit));
  }
  changeDelay(control: FormControl<number | null>, amount: number | null) {
    const seconds =
      amount === null ? null : amount * (this.delayUnit(control) === 'minutes' ? 60 : 1);
    control.setValue(
      seconds !== null && Math.abs(seconds - Math.round(seconds)) < 1e-7
        ? Math.round(seconds)
        : seconds,
    );
    this.form.markAsDirty();
  }
  readonly messageSections: readonly {
    event: NegotiationMessageEvent;
    title: string;
  }[] = [
    { event: 'counter', title: 'Gegenangebot' },
    { event: 'final', title: 'Letzter Preis' },
    { event: 'accepted', title: 'Angebot angenommen' },
    { event: 'after_final', title: 'Neues Angebot nach letztem Preis' },
    { event: 'after_acceptance', title: 'Neues Angebot nach Annahme' },
    { event: 'purchased', title: 'Artikel gekauft' },
  ];
  readonly messageForms = {
    accepted: new FormArray<ReturnType<typeof stepForm>>([]),
    counter: new FormArray<ReturnType<typeof stepForm>>([]),
    final: new FormArray<ReturnType<typeof stepForm>>([]),
    after_final: new FormArray<ReturnType<typeof stepForm>>([]),
    after_acceptance: new FormArray<ReturnType<typeof stepForm>>([]),
    buyer_accepted: new FormArray<ReturnType<typeof stepForm>>([]),
    purchased: new FormArray<ReturnType<typeof stepForm>>([]),
  };
  readonly form = new FormGroup({
    enabled: new FormControl(false, { nonNullable: true }),
    discountType: new FormControl<'amount' | 'percentage'>('amount', { nonNullable: true }),
    discountValue: new FormControl<number | null>(10),
    priceBands: new FormArray<ReturnType<typeof bandForm>>([]),
    stages: new FormArray([50, 80, 100].map(numberControl)),
    delaySeconds: numberControl(0),
    sendOrder: new FormControl<'offer_first' | 'message_first'>('offer_first', {
      nonNullable: true,
    }),
    purchaseEnabled: new FormControl(false, { nonNullable: true }),
    messages: new FormGroup(this.messageForms),
  });
  readonly previewPrice = numberControl(50);
  private readonly values = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });
  private readonly savedForm = signal('');
  readonly hasChanges = computed(() => {
    this.values();
    return JSON.stringify(this.form.getRawValue()) !== this.savedForm();
  });
  readonly canSave = computed(
    () => !!this.settings() && (this.hasChanges() || !!this.settings()?.legacy),
  );

  readonly selectedDelay = computed(() => {
    const delay = String(this.values().delaySeconds);
    return !this.customDelay() && this.delayOptions.some((option) => option.value === delay)
      ? delay
      : 'custom';
  });
  chooseDelay(selection: string | null) {
    if (selection === 'custom') {
      this.customDelay.set(true);
      return;
    }
    if (selection && this.delayOptions.some((option) => option.value === selection)) {
      this.customDelay.set(false);
      this.form.controls.delaySeconds.setValue(Number(selection));
      this.form.markAsDirty();
    }
  }
  readonly selectedSection = computed(
    () =>
      this.messageSections.find((section) => section.event === this.selectedEvent()) ??
      this.messageSections[0],
  );
  readonly failedEventCount = computed(
    () =>
      (this.settings()?.events ?? []).filter(
        (event) => historyStates[event.state].filter === 'failed',
      ).length,
  );
  readonly tabs = computed<readonly SegmentedTab[]>(() => [
    { value: 'prices', label: 'Preise' },
    { value: 'messages', label: 'Nachrichten' },
    {
      value: 'history',
      label: 'Verlauf',
      ...(this.failedEventCount() ? { count: this.failedEventCount() } : {}),
    },
  ]);
  readonly filteredEvents = computed(() => {
    const filter = this.historyFilter();
    return (this.settings()?.events ?? []).filter(
      (event) => filter === 'all' || historyStates[event.state].filter === filter,
    );
  });
  readonly visibleEvents = computed(() =>
    tablePageRows(this.filteredEvents(), this.historyPage(), this.historyPageSize),
  );
  /** Breite je Stufe im Balken: Zuwachs gegenüber der vorherigen Stufe in Prozent. */
  readonly stageWidths = computed(() => {
    const stages = this.values().stages ?? [];
    return stages.map((stage, index) =>
      Math.max(0, Math.min(100, stage ?? 0) - Math.min(100, (index ? stages[index - 1] : 0) ?? 0)),
    );
  });
  private readonly price = toSignal(this.previewPrice.valueChanges, { initialValue: 50 });
  readonly preview = computed(() => {
    this.values();
    const config = this.config();
    if (!isNegotiationConfig(config)) return null;
    try {
      return calculateNegotiationPrices(Math.round((this.price() ?? 0) * 100), config);
    } catch {
      return null;
    }
  });
  /** Tatsächlicher Rabatt je Stufe, damit „10 %“ nicht als 10 % vom Preis gelesen wird. */
  readonly stageDiscountLabels = computed(() => {
    const preview = this.preview();
    if (!preview) return [];
    const config = this.config();
    const format = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
    if (config.discountType === 'percentage' && !config.priceBands.length)
      return config.stages.map(
        (stage) => `${format.format((config.discountValue * stage) / 100)} % vom Preis`,
      );
    // Feste Beträge und Preisgrenzen ergeben je Artikelpreis einen anderen Prozentsatz.
    const priceCents = Math.round((this.price() ?? 0) * 100);
    return preview.stagePriceCents.map(
      (stagePrice) =>
        `${format.format(((priceCents - stagePrice) / priceCents) * 100)} % bei ${this.formatPrice(priceCents)}`,
    );
  });
  private readonly context = computed(() => {
    const user = this.auth.currentUser();
    const workspace = this.workspace.currentWorkspace();
    return user && workspace && !workspace.archived_at && this.store.canManage()
      ? JSON.stringify([user.id, workspace.id])
      : null;
  });
  private revision = 0;
  private destroyed = false;
  constructor() {
    effect(() => {
      this.context();
      untracked(() => {
        this.revision++;
        this.settings.set(null);
        this.busy.set(false);
        this.showError(null);
        this.saved.set(false);
        this.apply(createDefaultNegotiationConfig(), false);
        void this.reload(false, true);
      });
    });
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden' && !this.busy()) void this.reload(true);
    }, 60_000);
    inject(DestroyRef).onDestroy(() => {
      this.showError(null);
      this.destroyed = true;
      this.revision++;
      clearInterval(timer);
    });
  }
  selectTab(value: string): void {
    if (value === 'prices' || value === 'messages' || value === 'history')
      this.activeTab.set(value);
  }
  setHistoryFilter(filter: NegotiationHistoryFilter): void {
    this.historyFilter.set(filter);
    this.historyPage.set(1);
    this.expandedEventId.set(null);
  }
  toggleEvent(id: string): void {
    this.expandedEventId.update((current) => (current === id ? null : id));
  }
  historyState(event: NegotiationHistory) {
    return historyStates[event.state];
  }
  historyReason(event: NegotiationHistory): string | null {
    if (event.state === 'outcome_unknown')
      return 'Die Ausführung konnte nicht bestätigt werden. Prüfe zuerst das Gespräch auf Vinted und wiederhole die Aktion nicht ungeprüft.';
    if (event.state === 'failed' && event.errorCode)
      return 'Diese Aktion konnte nicht ausgeführt werden. Prüfe das Gespräch auf Vinted und die Kontofreigabe.';
    return null;
  }
  stepCount(event: NegotiationMessageEvent): number {
    this.values();
    return this.messageForms[event].length;
  }
  rememberCaret(control: FormControl<string>, event: FocusEvent): void {
    this.caret.remember(control, event);
  }
  insertPlaceholder(placeholder: MessagePlaceholder): void {
    const first = this.messageForms[this.selectedEvent()].at(0)?.controls.templates.at(0);
    if (!first) return;
    this.caret.insert(placeholder, first);
    this.form.markAsDirty();
  }
  discard(): void {
    const settings = this.settings();
    this.apply(settings?.config ?? createDefaultNegotiationConfig(), settings?.enabled ?? false);
  }
  addBand() {
    if (this.form.controls.priceBands.length < 20) {
      this.form.controls.priceBands.push(bandForm());
      this.form.markAsDirty();
    }
  }
  addStage() {
    if (this.form.controls.stages.length < 10) {
      this.form.controls.stages.push(numberControl(100));
      this.form.markAsDirty();
    }
  }
  addStep(event: NegotiationMessageEvent) {
    if (event !== 'buyer_accepted' && this.messageForms[event].length < 5) {
      this.messageForms[event].push(stepForm());
      this.form.markAsDirty();
    }
  }
  addAlternative(step: ReturnType<typeof stepForm>) {
    if (step.controls.templates.length < 10) {
      step.controls.templates.push(textControl());
      this.form.markAsDirty();
    }
  }
  removeBand(index: number) {
    this.form.controls.priceBands.removeAt(index);
    this.form.markAsDirty();
  }
  removeStage(index: number) {
    if (this.form.controls.stages.length > 1) {
      this.form.controls.stages.removeAt(index);
      this.form.markAsDirty();
    }
  }
  removeStep(event: NegotiationMessageEvent, index: number) {
    this.messageForms[event].removeAt(index);
    this.caret.reset();
    this.form.markAsDirty();
  }
  removeAlternative(step: ReturnType<typeof stepForm>, index: number) {
    if (step.controls.templates.length > 1) {
      step.controls.templates.removeAt(index);
      this.caret.reset();
      this.form.markAsDirty();
    }
  }
  config(): VintedNegotiationConfig {
    const values = this.form.getRawValue();
    return {
      discountType: values.discountType,
      discountValue: values.discountValue ?? -1,
      priceBands: values.priceBands.map((band) => ({
        discountType: band.discountType,
        discountValue: band.discountValue ?? -1,
        upToCents:
          band.upTo === null
            ? null
            : Math.abs(band.upTo * 100 - Math.round(band.upTo * 100)) < 1e-7
              ? Math.round(band.upTo * 100)
              : band.upTo * 100,
      })),
      stages: values.stages.map((stage) => stage ?? -1),
      delaySeconds: values.delaySeconds ?? -1,
      sendOrder: values.sendOrder,
      purchaseEnabled: values.purchaseEnabled,
      messages: {
        accepted: this.steps('accepted'),
        counter: this.steps('counter'),
        final: this.steps('final'),
        after_final: this.steps('after_final'),
        after_acceptance: this.steps('after_acceptance'),
        buyer_accepted: this.settings()?.config.messages.buyer_accepted ?? [],
        purchased: this.steps('purchased'),
      },
    };
  }
  private steps(event: NegotiationMessageEvent): readonly NegotiationMessageStep[] {
    return this.messageForms[event].getRawValue().map((step) => ({
      templates: step.templates.map((text) =>
        storeMessagePlaceholders(text, negotiationMessagePlaceholders),
      ),
      delaySeconds: step.delaySeconds ?? -1,
    }));
  }
  async reload(background = false, opening = false) {
    const workspaceId = this.workspace.currentWorkspace()?.id;
    const context = this.context();
    if (!workspaceId || !context || this.busy()) {
      if (!context) this.loading.set(false);
      return;
    }
    const revision = ++this.revision;
    if (!background) this.loading.set(true);
    try {
      const key = vintedPreparedReadKeys.negotiation(workspaceId);
      const read = () => this.api.read(workspaceId);
      // Nur beim Öffnen gilt der vorbereitete Stand; später wird immer neu gelesen.
      const settings = opening
        ? (this.preparedReads.take<NegotiationSettings>(key)?.value ??
          (await this.preparedReads.read(key, read)))
        : await read();
      if (!this.current(context, revision)) return;
      const previous = this.settings();
      this.settings.set(
        this.hasChanges() && previous
          ? { ...previous, active: settings.active, events: settings.events }
          : settings,
      );
      if (!this.hasChanges()) this.apply(settings.config, settings.enabled);
    } catch (error) {
      if (this.current(context, revision))
        this.showError(
          error instanceof Error
            ? error.message
            : 'Die Einstellungen konnten nicht geladen werden.',
        );
    } finally {
      if (this.current(context, revision)) this.loading.set(false);
    }
  }
  async save() {
    const settings = this.settings();
    const context = this.context();
    if (!settings || !context || !this.canSave() || this.busy() || this.loading()) return;
    const config = this.config();
    const enabled = this.form.controls.enabled.value;
    if (!isNegotiationConfig(config)) {
      this.showError(
        'Prüfe Nachlass, aufsteigende Preisbereiche und Stufen (letzte Stufe 100), Texte und Wartezeiten.',
      );
      return;
    }
    const revision = ++this.revision;
    this.busy.set(true);
    this.showError(null);
    this.saved.set(false);
    try {
      const saved = await this.api.save(settings, enabled, config);
      if (!this.current(context, revision)) return;
      this.settings.set(saved);
      this.apply(saved.config, saved.enabled);
      this.saved.set(true);
    } catch (error) {
      if (this.current(context, revision))
        this.showError(
          error instanceof Error
            ? error.message
            : 'Die Einstellungen konnten nicht gespeichert werden.',
        );
    } finally {
      if (this.current(context, revision)) this.busy.set(false);
    }
  }
  private showError(message: string | null): void {
    const previous = this.errorToast();
    if (previous !== null) this.toast.dismiss(previous);
    this.error.set(message);
    this.errorToast.set(message ? this.toast.error(message) : null);
  }
  private current(context: string, revision: number) {
    return !this.destroyed && context === this.context() && revision === this.revision;
  }
  private apply(config: VintedNegotiationConfig, enabled: boolean) {
    this.customDelay.set(false);
    this.caret.reset();
    this.form.patchValue({
      enabled,
      discountType: config.discountType,
      discountValue: config.discountValue,
      delaySeconds: config.delaySeconds,
      sendOrder: config.sendOrder,
      purchaseEnabled: config.purchaseEnabled,
    });
    this.form.controls.priceBands.clear();
    config.priceBands.forEach((band) => this.form.controls.priceBands.push(bandForm(band)));
    this.form.controls.stages.clear();
    config.stages.forEach((stage) => this.form.controls.stages.push(numberControl(stage)));
    for (const section of this.messageSections) {
      const steps = this.messageForms[section.event];
      steps.clear();
      config.messages[section.event].forEach((step) => steps.push(stepForm(step)));
    }
    this.delayUnits.set(
      new Map(
        [
          this.form.controls.delaySeconds,
          ...this.messageSections.flatMap((section) =>
            this.messageForms[section.event].controls.map((step) => step.controls.delaySeconds),
          ),
        ].map((control) => [
          control,
          control.value && control.value % 60 === 0 ? 'minutes' : 'seconds',
        ]),
      ),
    );
    this.savedForm.set(JSON.stringify(this.form.getRawValue()));
    this.form.markAsPristine();
  }
  formatPrice(cents: number) {
    return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(
      cents / 100,
    );
  }
}
