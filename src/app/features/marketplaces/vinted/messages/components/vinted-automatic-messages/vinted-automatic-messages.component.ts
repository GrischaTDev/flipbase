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
import {
  LucideArrowDown,
  LucideArrowUp,
  LucideChevronDown,
  LucideChevronRight,
  LucidePlus,
  LucideX,
} from '@lucide/angular';
import { AuthService } from '../../../../../../core/services/auth.service';
import { PreparedReadService } from '../../../../../../core/services/prepared-read.service';
import { WorkspaceService } from '../../../../../../core/services/workspace.service';
import {
  BadgeComponent,
  type BadgeTone,
} from '../../../../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../../../../shared/components/custom-select/custom-select.component';
import { DataTableComponent } from '../../../../../../shared/components/data-table/data-table.component';
import { DatePickerComponent } from '../../../../../../shared/components/date-picker/date-picker.component';
import { NumberInputComponent } from '../../../../../../shared/components/number-input/number-input.component';
import {
  SegmentedTabsComponent,
  type SegmentedTab,
} from '../../../../../../shared/components/segmented-tabs/segmented-tabs.component';
import { tablePageRows } from '../../../../../../shared/components/table-pager/table-page';
import { TextFieldComponent } from '../../../../../../shared/components/text-field/text-field.component';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import { MarketplaceAccountStore } from '../../../accounts/services/marketplace-account.store';
import { vintedPreparedReadKeys } from '../../../services/vinted-prepared-read-keys';
import {
  AUTOMATIC_MESSAGE_TRIGGERS,
  automaticMessageAbsenceModeLabels,
  automaticMessageStateLabels,
  automaticMessageStoppedReasons,
  automaticMessageTriggerDescriptions,
  automaticMessageTriggerLabels,
  createDefaultAutomaticMessagesConfig,
  hasEnabledAutomaticMessageTrigger,
  isAutomaticMessagesConfig,
  type AutomaticMessageAbsenceMode,
  type AutomaticMessageHistory,
  type AutomaticMessageSettings,
  type AutomaticMessageStep,
  type AutomaticMessageTimeRule,
  type AutomaticMessageTrigger,
  type VintedAutomaticMessagesConfig,
} from '../../models/vinted-automatic-messages';
import {
  MessageTextCaret,
  automaticMessagePlaceholders,
  placeholderLabel,
  showMessagePlaceholders,
  storeMessagePlaceholders,
  type MessagePlaceholder,
} from '../../models/message-placeholders';
import {
  AutomaticMessagesApiError,
  VintedAutomaticMessagesApiService,
} from '../../services/vinted-automatic-messages-api.service';

export type AutomaticMessageHistoryFilter = 'all' | 'sent' | 'failed';
export type AutomaticMessagesTab = 'messages' | 'absence' | 'history';

const historyStates: Readonly<
  Record<
    AutomaticMessageHistory['state'],
    { label: string; tone: BadgeTone; filter: AutomaticMessageHistoryFilter | null }
  >
> = {
  queued: { label: automaticMessageStateLabels.queued, tone: 'info', filter: null },
  claimed: { label: automaticMessageStateLabels.claimed, tone: 'info', filter: null },
  sending: { label: automaticMessageStateLabels.sending, tone: 'info', filter: null },
  sent: { label: automaticMessageStateLabels.sent, tone: 'success', filter: 'sent' },
  failed: { label: automaticMessageStateLabels.failed, tone: 'critical', filter: 'failed' },
  outcome_unknown: {
    label: automaticMessageStateLabels.outcome_unknown,
    tone: 'caution',
    filter: 'failed',
  },
  skipped: { label: automaticMessageStateLabels.skipped, tone: 'neutral', filter: null },
  cancelled: { label: automaticMessageStateLabels.cancelled, tone: 'neutral', filter: null },
};

const WEEKDAY_LABELS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'] as const;

const numberControl = (amount: number | null) => new FormControl<number | null>(amount);
const textControl = (text = '') => new FormControl(text, { nonNullable: true });

function stepForm(step?: AutomaticMessageStep) {
  return new FormGroup({
    delaySeconds: numberControl(step?.delaySeconds ?? 0),
    templates: new FormArray(
      (step?.templates ?? ['']).map((text) =>
        textControl(showMessagePlaceholders(text, automaticMessagePlaceholders)),
      ),
    ),
  });
}

function timeRuleForm(rule?: AutomaticMessageTimeRule) {
  return new FormGroup({
    name: new FormControl(rule?.name ?? 'Zeitregel', { nonNullable: true }),
    days: new FormArray(
      WEEKDAY_LABELS.map(
        (_, index) =>
          new FormControl(rule?.days.includes(index + 1) ?? false, { nonNullable: true }),
      ),
    ),
    startHour: new FormControl<number | null>(rule?.startHour ?? null),
    endHour: new FormControl<number | null>(rule?.endHour ?? null),
    templates: new FormArray(
      (rule?.templates ?? ['']).map((text) =>
        textControl(showMessagePlaceholders(text, automaticMessagePlaceholders)),
      ),
    ),
  });
}

function triggerForm() {
  return new FormGroup({
    enabled: new FormControl(false, { nonNullable: true }),
    steps: new FormArray<ReturnType<typeof stepForm>>([]),
    timeRules: new FormArray<ReturnType<typeof timeRuleForm>>([]),
  });
}

function splitLocalDateTime(value: string | null): { date: string | null; time: string } {
  if (!value) return { date: null, time: '' };
  const [date, time] = value.split('T');
  return { date: date || null, time: time || '' };
}

function joinLocalDateTime(date: string | null, time: string, fallbackTime: string): string | null {
  const cleanDate = (date ?? '').trim();
  if (!cleanDate) return null;
  const cleanTime = time.trim() || fallbackTime;
  return `${cleanDate}T${cleanTime}`;
}

@Component({
  selector: 'app-vinted-automatic-messages',
  templateUrl: './vinted-automatic-messages.component.html',
  imports: [
    ReactiveFormsModule,
    DatePipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    CustomCheckboxComponent,
    CustomSelectComponent,
    DataTableComponent,
    DatePickerComponent,
    NumberInputComponent,
    SegmentedTabsComponent,
    TextFieldComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VintedAutomaticMessagesComponent {
  readonly store = inject(MarketplaceAccountStore);
  private readonly api = inject(VintedAutomaticMessagesApiService);
  private readonly preparedReads = inject(PreparedReadService);
  private readonly auth = inject(AuthService);
  private readonly workspace = inject(WorkspaceService);
  private readonly toast = inject(ToastService);
  private readonly errorToast = signal<number | null>(null);

  readonly settings = signal<AutomaticMessageSettings | null>(null);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly saved = signal(false);

  readonly activeTab = signal<AutomaticMessagesTab>('messages');
  readonly selectedTrigger = signal<AutomaticMessageTrigger>('sold');
  readonly historyFilter = signal<AutomaticMessageHistoryFilter>('all');
  readonly historyPage = signal(1);
  readonly historyPageSize = 10;
  readonly expandedEventId = signal<string | null>(null);

  readonly addIcon = LucidePlus;
  readonly removeIcon = LucideX;
  readonly openIcon = LucideChevronDown;
  readonly closedIcon = LucideChevronRight;
  readonly upIcon = LucideArrowUp;
  readonly downIcon = LucideArrowDown;

  readonly days = WEEKDAY_LABELS;
  readonly placeholders = automaticMessagePlaceholders;
  readonly placeholderLabel = placeholderLabel;
  readonly triggerLabels = automaticMessageTriggerLabels;
  readonly triggerDescriptions = automaticMessageTriggerDescriptions;
  private readonly caret = new MessageTextCaret<FormControl<string>>();
  private readonly openedRules = signal(new Set<ReturnType<typeof timeRuleForm>>());
  private readonly delayUnits = signal(new Map<FormControl<number | null>, string>());

  readonly triggers = AUTOMATIC_MESSAGE_TRIGGERS;

  readonly absenceModeOptions: readonly { value: AutomaticMessageAbsenceMode; label: string }[] = [
    { value: 'message', label: automaticMessageAbsenceModeLabels.message },
    { value: 'delay', label: automaticMessageAbsenceModeLabels.delay },
    { value: 'pause', label: automaticMessageAbsenceModeLabels.pause },
  ];

  readonly delayUnitOptions = [
    { value: 'seconds', label: 'Sekunden' },
    { value: 'minutes', label: 'Minuten' },
  ];

  readonly historyOptions = [
    { value: 'all', label: 'Alle' },
    { value: 'sent', label: 'Gesendet' },
    { value: 'failed', label: 'Fehler' },
  ] as const;

  readonly triggerForms = {
    sold: triggerForm(),
    shipment_sent: triggerForm(),
    order_completed: triggerForm(),
    feedback_received: triggerForm(),
  };

  readonly form = new FormGroup({
    enabled: new FormControl(false, { nonNullable: true }),
    excludedConnectionIds: new FormControl<readonly string[]>([], { nonNullable: true }),
    absence: new FormGroup({
      enabled: new FormControl(false, { nonNullable: true }),
      startDate: new FormControl<string | null>(null),
      startTime: new FormControl('', { nonNullable: true }),
      endDate: new FormControl<string | null>(null),
      endTime: new FormControl('', { nonNullable: true }),
      mode: new FormControl<AutomaticMessageAbsenceMode>('message', { nonNullable: true }),
      templates: new FormArray<FormControl<string>>([]),
    }),
    triggers: new FormGroup(this.triggerForms),
  });

  private readonly values = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });
  private readonly savedForm = signal('');

  readonly hasChanges = computed(() => {
    this.values();
    return JSON.stringify(this.form.getRawValue()) !== this.savedForm();
  });

  readonly canManage = computed(() => this.store.canManage());
  readonly formDisabled = computed(
    () => this.busy() || this.loading() || !this.settings() || !this.canManage(),
  );
  readonly canSave = computed(() => !!this.settings() && this.canManage() && this.hasChanges());

  readonly connectedAccounts = computed(() =>
    this.store
      .connections()
      .filter((connection) => connection.status === 'connected' && !connection.accountBanned),
  );

  readonly hasActiveTriggerInSettings = computed(() => {
    const current = this.settings();
    return !!current && current.enabled && hasEnabledAutomaticMessageTrigger(current.config);
  });

  readonly tabs = computed<readonly SegmentedTab[]>(() => [
    { value: 'messages', label: 'Nachrichten' },
    {
      value: 'absence',
      label: this.form.controls.absence.controls.enabled.value
        ? 'Abwesenheit (aktiv)'
        : 'Abwesenheit',
    },
    { value: 'history', label: 'Verlauf', count: this.settings()?.events.length ?? 0 },
  ]);

  readonly filteredEvents = computed(() => {
    const events = this.settings()?.events ?? [];
    const filter = this.historyFilter();
    if (filter === 'all') return events;
    return events.filter((event) => historyStates[event.state].filter === filter);
  });

  readonly visibleEvents = computed(() =>
    tablePageRows(this.filteredEvents(), this.historyPage(), this.historyPageSize),
  );

  readonly absenceValidationMessage = computed(() => {
    this.values();
    const absence = this.form.controls.absence.getRawValue();
    if (!absence.enabled) return null;
    const startsAt = joinLocalDateTime(absence.startDate, absence.startTime, '00:00');
    const endsAt = joinLocalDateTime(absence.endDate, absence.endTime, '23:59');
    if (absence.mode === 'delay' && !endsAt)
      return 'Für verzögerte Nachrichten wird ein Enddatum benötigt.';
    if (startsAt && endsAt && startsAt >= endsAt)
      return 'Das Ende der Abwesenheit muss nach dem Beginn liegen.';
    if (
      absence.mode === 'message' &&
      !absence.templates.some((template) => template.trim().length > 0)
    )
      return 'Bitte hinterlege mindestens einen Abwesenheitstext.';
    return null;
  });

  private loadId = 0;

  constructor() {
    effect(() => {
      const workspaceId = this.workspace.currentWorkspace()?.id;
      const userId = this.auth.currentUser()?.id;
      if (!workspaceId || !userId) {
        this.settings.set(null);
        return;
      }
      untracked(() => void this.load(workspaceId, true));
    });

    effect(() => {
      const message = this.error();
      untracked(() => {
        const activeId = this.errorToast();
        if (activeId !== null) {
          this.toast.dismiss(activeId);
          this.errorToast.set(null);
        }
        if (message) this.errorToast.set(this.toast.error(message));
      });
    });

    inject(DestroyRef).onDestroy(() => {
      const activeId = this.errorToast();
      if (activeId !== null) this.toast.dismiss(activeId);
    });
  }

  selectTab(value: string): void {
    if (value === 'messages' || value === 'absence' || value === 'history') {
      this.activeTab.set(value);
      this.error.set(null);
    }
  }

  selectTrigger(trigger: AutomaticMessageTrigger): void {
    this.selectedTrigger.set(trigger);
    this.caret.reset();
  }

  selectedTriggerForm() {
    return this.triggerForms[this.selectedTrigger()];
  }

  triggerStepCount(trigger: AutomaticMessageTrigger): number {
    return this.triggerForms[trigger].controls.steps.length;
  }

  triggerEnabled(trigger: AutomaticMessageTrigger): boolean {
    this.values();
    return this.triggerForms[trigger].controls.enabled.value;
  }

  delayUnit(control: FormControl<number | null>): string {
    return this.delayUnits().get(control) ?? 'seconds';
  }

  delayAmount(control: FormControl<number | null>): number | null {
    const seconds = control.value;
    return seconds === null ? null : seconds / (this.delayUnit(control) === 'minutes' ? 60 : 1);
  }

  chooseDelayUnit(control: FormControl<number | null>, unit: string | null): void {
    if (unit !== 'seconds' && unit !== 'minutes') return;
    this.delayUnits.update((units) => new Map(units).set(control, unit));
  }

  changeDelay(control: FormControl<number | null>, amount: number | null): void {
    const seconds =
      amount === null ? null : amount * (this.delayUnit(control) === 'minutes' ? 60 : 1);
    control.setValue(
      seconds !== null && Math.abs(seconds - Math.round(seconds)) < 1e-7
        ? Math.round(seconds)
        : seconds,
    );
    this.form.markAsDirty();
  }

  setAccountIncluded(connectionId: string, included: boolean): void {
    const current = this.form.controls.excludedConnectionIds.value;
    const next = included
      ? current.filter((id) => id !== connectionId)
      : current.includes(connectionId)
        ? current
        : [...current, connectionId];
    this.form.controls.excludedConnectionIds.setValue(next);
    this.form.markAsDirty();
  }

  addStep(trigger: AutomaticMessageTrigger): void {
    const list = this.triggerForms[trigger].controls.steps;
    if (list.length >= 5) return;
    list.push(stepForm());
    this.form.markAsDirty();
  }

  removeStep(trigger: AutomaticMessageTrigger, index: number): void {
    const list = this.triggerForms[trigger].controls.steps;
    list.removeAt(index);
    this.form.markAsDirty();
  }

  addAlternative(step: ReturnType<typeof stepForm>): void {
    if (step.controls.templates.length >= 10) return;
    step.controls.templates.push(textControl());
    this.form.markAsDirty();
  }

  removeAlternative(step: ReturnType<typeof stepForm>, index: number): void {
    if (step.controls.templates.length <= 1) return;
    step.controls.templates.removeAt(index);
    this.form.markAsDirty();
  }

  addTimeRule(trigger: AutomaticMessageTrigger): void {
    const list = this.triggerForms[trigger].controls.timeRules;
    if (list.length >= 20) return;
    const rule = timeRuleForm({
      name: `Zeitregel ${list.length + 1}`,
      days: [],
      startHour: null,
      endHour: null,
      templates: [''],
    });
    list.push(rule);
    this.openedRules.update((opened) => new Set(opened).add(rule));
    this.form.markAsDirty();
  }

  removeTimeRule(trigger: AutomaticMessageTrigger, index: number): void {
    const list = this.triggerForms[trigger].controls.timeRules;
    const removed = list.at(index);
    list.removeAt(index);
    this.openedRules.update((opened) => {
      const next = new Set(opened);
      next.delete(removed);
      return next;
    });
    this.form.markAsDirty();
  }

  moveTimeRule(trigger: AutomaticMessageTrigger, index: number, delta: -1 | 1): void {
    const list = this.triggerForms[trigger].controls.timeRules;
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    const rule = list.at(index);
    list.removeAt(index);
    list.insert(target, rule);
    this.form.markAsDirty();
  }

  isRuleOpen(rule: ReturnType<typeof timeRuleForm>): boolean {
    return this.openedRules().has(rule);
  }

  toggleRule(rule: ReturnType<typeof timeRuleForm>): void {
    this.openedRules.update((opened) => {
      const next = new Set(opened);
      if (next.has(rule)) next.delete(rule);
      else next.add(rule);
      return next;
    });
  }

  toggleRuleDay(rule: ReturnType<typeof timeRuleForm>, dayIndex: number): void {
    const control = rule.controls.days.at(dayIndex);
    control.setValue(!control.value);
    this.form.markAsDirty();
  }

  addRuleTemplate(rule: ReturnType<typeof timeRuleForm>): void {
    if (rule.controls.templates.length >= 10) return;
    rule.controls.templates.push(textControl());
    this.form.markAsDirty();
  }

  removeRuleTemplate(rule: ReturnType<typeof timeRuleForm>, index: number): void {
    if (rule.controls.templates.length <= 1) return;
    rule.controls.templates.removeAt(index);
    this.form.markAsDirty();
  }

  ruleSummary(rule: ReturnType<typeof timeRuleForm>): readonly string[] {
    const parts: string[] = [];
    const selectedDays = rule.controls.days.controls
      .map((control, index) => (control.value ? WEEKDAY_LABELS[index] : null))
      .filter((label): label is (typeof WEEKDAY_LABELS)[number] => label !== null);
    if (selectedDays.length) parts.push(selectedDays.join(', '));
    const start = rule.controls.startHour.value;
    const end = rule.controls.endHour.value;
    if (start !== null && end !== null) parts.push(`${start}–${end} Uhr`);
    if (!parts.length) parts.push('Jederzeit');
    return parts;
  }

  addAbsenceTemplate(): void {
    const list = this.form.controls.absence.controls.templates;
    if (list.length >= 10) return;
    list.push(textControl());
    this.form.markAsDirty();
  }

  removeAbsenceTemplate(index: number): void {
    const list = this.form.controls.absence.controls.templates;
    if (list.length <= 1 && this.form.controls.absence.controls.mode.value === 'message') return;
    list.removeAt(index);
    this.form.markAsDirty();
  }

  onAbsenceModeChange(mode: string | null): void {
    if (mode !== 'message' && mode !== 'pause' && mode !== 'delay') return;
    this.form.controls.absence.controls.mode.setValue(mode);
    if (mode === 'message' && this.form.controls.absence.controls.templates.length === 0) {
      this.form.controls.absence.controls.templates.push(textControl());
    }
    this.form.markAsDirty();
  }

  rememberCaret(control: FormControl<string>, event: FocusEvent): void {
    this.caret.remember(control, event);
  }

  insertPlaceholder(placeholder: MessagePlaceholder, fallback?: FormControl<string>): void {
    const defaultTarget =
      fallback ??
      this.selectedTriggerForm().controls.steps.at(0)?.controls.templates.at(0) ??
      this.form.controls.absence.controls.templates.at(0);
    if (!defaultTarget) return;
    this.caret.insert(placeholder, defaultTarget);
    this.form.markAsDirty();
  }

  setHistoryFilter(filter: string): void {
    if (filter === 'all' || filter === 'sent' || filter === 'failed') {
      this.historyFilter.set(filter);
      this.historyPage.set(1);
    }
  }

  historyState(event: AutomaticMessageHistory) {
    return historyStates[event.state];
  }

  historyDetails(event: AutomaticMessageHistory): string | null {
    const parts: string[] = [];
    if (event.errorCode) {
      parts.push(
        automaticMessageStoppedReasons[event.errorCode] ??
          'Versand konnte nicht abgeschlossen werden.',
      );
    }
    if (event.text) parts.push(event.text);
    return parts.length ? parts.join(' — ') : null;
  }

  toggleEvent(id: string): void {
    this.expandedEventId.update((current) => (current === id ? null : id));
  }

  reload(): void {
    const workspaceId = this.workspace.currentWorkspace()?.id;
    if (workspaceId) void this.load(workspaceId, false);
  }

  discard(): void {
    const current = this.settings();
    if (!current) return;
    this.applySettings(current);
    this.error.set(null);
    this.saved.set(false);
  }

  async save(): Promise<void> {
    const current = this.settings();
    if (!current || this.busy() || !this.canManage()) return;
    const config = this.buildConfig();
    if (!config || !isAutomaticMessagesConfig(config)) {
      this.error.set(
        this.absenceValidationMessage() ??
          'Prüfe Deine Texte, Wartezeiten, Zeitregeln und Abwesenheitsangaben.',
      );
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    this.saved.set(false);
    try {
      const updated = await this.api.save(current, this.form.controls.enabled.value, config);
      this.settings.set(updated);
      this.applySettings(updated);
      this.saved.set(true);
    } catch (error) {
      this.error.set(
        error instanceof AutomaticMessagesApiError
          ? error.message
          : 'Die Einstellungen konnten nicht gespeichert werden.',
      );
    } finally {
      this.busy.set(false);
    }
  }

  private async load(workspaceId: string, usePrepared: boolean): Promise<void> {
    const request = ++this.loadId;
    this.loading.set(true);
    this.error.set(null);
    this.saved.set(false);
    try {
      const key = vintedPreparedReadKeys.automaticMessages(workspaceId);
      const read = () => this.api.read(workspaceId);
      const loaded = usePrepared
        ? (this.preparedReads.take<AutomaticMessageSettings>(key)?.value ??
          (await this.preparedReads.read(key, read)))
        : await read();
      if (request !== this.loadId) return;
      this.settings.set(loaded);
      this.applySettings(loaded);
    } catch (error) {
      if (request !== this.loadId) return;
      this.error.set(
        error instanceof AutomaticMessagesApiError
          ? error.message
          : 'Die automatischen Nachrichten konnten nicht geladen werden.',
      );
    } finally {
      if (request === this.loadId) this.loading.set(false);
    }
  }

  private applySettings(loaded: AutomaticMessageSettings): void {
    const config = loaded.config ?? createDefaultAutomaticMessagesConfig();
    this.form.controls.enabled.setValue(loaded.enabled, { emitEvent: false });
    this.form.controls.excludedConnectionIds.setValue([...(config.excludedConnectionIds ?? [])], {
      emitEvent: false,
    });

    const start = splitLocalDateTime(config.absence.startsAt);
    const end = splitLocalDateTime(config.absence.endsAt);
    const absenceForm = this.form.controls.absence;
    absenceForm.controls.enabled.setValue(config.absence.enabled, { emitEvent: false });
    absenceForm.controls.startDate.setValue(start.date, { emitEvent: false });
    absenceForm.controls.startTime.setValue(start.time, { emitEvent: false });
    absenceForm.controls.endDate.setValue(end.date, { emitEvent: false });
    absenceForm.controls.endTime.setValue(end.time, { emitEvent: false });
    absenceForm.controls.mode.setValue(config.absence.mode, { emitEvent: false });
    absenceForm.controls.templates.clear({ emitEvent: false });
    const absenceTemplates = config.absence.templates.length
      ? config.absence.templates
      : config.absence.mode === 'message'
        ? ['']
        : [];
    for (const template of absenceTemplates) {
      absenceForm.controls.templates.push(
        textControl(showMessagePlaceholders(template, automaticMessagePlaceholders)),
        { emitEvent: false },
      );
    }

    const nextUnits = new Map<FormControl<number | null>, string>();
    for (const trigger of AUTOMATIC_MESSAGE_TRIGGERS) {
      const cfg = config.triggers[trigger];
      const group = this.triggerForms[trigger];
      group.controls.enabled.setValue(cfg.enabled, { emitEvent: false });
      group.controls.steps.clear({ emitEvent: false });
      for (const step of cfg.steps) {
        const control = stepForm(step);
        if (step.delaySeconds >= 60 && step.delaySeconds % 60 === 0) {
          nextUnits.set(control.controls.delaySeconds, 'minutes');
        }
        group.controls.steps.push(control, { emitEvent: false });
      }
      group.controls.timeRules.clear({ emitEvent: false });
      for (const rule of cfg.timeRules) {
        group.controls.timeRules.push(timeRuleForm(rule), { emitEvent: false });
      }
    }
    this.delayUnits.set(nextUnits);
    this.openedRules.set(new Set());
    this.caret.reset();
    this.form.markAsPristine();
    this.savedForm.set(JSON.stringify(this.form.getRawValue()));
  }

  private buildConfig(): VintedAutomaticMessagesConfig | null {
    const raw = this.form.getRawValue();
    const startsAt = joinLocalDateTime(raw.absence.startDate, raw.absence.startTime, '00:00');
    const endsAt = joinLocalDateTime(raw.absence.endDate, raw.absence.endTime, '23:59');
    const absenceTemplates = raw.absence.templates
      .map((text) => storeMessagePlaceholders(text, automaticMessagePlaceholders))
      .filter((text) => text.trim().length > 0);

    const buildTrigger = (trigger: AutomaticMessageTrigger) => {
      const source = raw.triggers[trigger];
      const steps: AutomaticMessageStep[] = source.steps.map((step) => ({
        delaySeconds: Math.round(step.delaySeconds ?? 0),
        templates: step.templates.map((text) =>
          storeMessagePlaceholders(text, automaticMessagePlaceholders),
        ),
      }));
      const timeRules: AutomaticMessageTimeRule[] = source.timeRules.map((rule) => ({
        name: rule.name.trim(),
        days: rule.days
          .map((selected, index) => (selected ? index + 1 : null))
          .filter((day): day is number => day !== null),
        startHour: rule.startHour,
        endHour: rule.endHour,
        templates: rule.templates.map((text) =>
          storeMessagePlaceholders(text, automaticMessagePlaceholders),
        ),
      }));
      return {
        enabled: source.enabled,
        steps,
        timeRules,
      };
    };

    const config: VintedAutomaticMessagesConfig = {
      timezone: 'Europe/Berlin',
      ...(raw.excludedConnectionIds.length
        ? { excludedConnectionIds: [...raw.excludedConnectionIds] }
        : {}),
      absence: {
        enabled: raw.absence.enabled,
        startsAt,
        endsAt,
        mode: raw.absence.mode,
        templates: raw.absence.mode === 'message' ? absenceTemplates : [],
      },
      triggers: {
        sold: buildTrigger('sold'),
        shipment_sent: buildTrigger('shipment_sent'),
        order_completed: buildTrigger('order_completed'),
        feedback_received: buildTrigger('feedback_received'),
      },
    };
    return isAutomaticMessagesConfig(config) ? config : null;
  }
}
