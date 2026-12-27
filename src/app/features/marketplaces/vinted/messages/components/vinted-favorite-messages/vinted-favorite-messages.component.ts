import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { FormArray, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  LucideArrowDown,
  LucideArrowUp,
  LucideChevronDown,
  LucideChevronRight,
  LucideX,
} from '@lucide/angular';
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
import { VintedFavoriteMessageApiService } from '../../services/vinted-favorite-message-api.service';
import { vintedPreparedReadKeys } from '../../../services/vinted-prepared-read-keys';
import { VintedLocalExtensionBridge } from '../../../accounts/services/vinted-local-extension-bridge';
import {
  favoriteMessageStateLabels,
  favoriteOfferStateLabels,
  favoriteOfferPriceCents,
  validateFavoriteOffer,
  validateFavoriteMessageConfig,
  type FavoriteMessageConfig,
  type FavoriteMessageEvent,
  type FavoriteMessageRule,
  type FavoriteMessageSettings,
  type FavoriteOfferConfig,
} from '../../models/vinted-favorite-messages';
import {
  favoriteMessagePlaceholders,
  MessageTextCaret,
  placeholderLabel,
  showMessagePlaceholders,
  storeMessagePlaceholders,
  type MessagePlaceholder,
} from '../../models/message-placeholders';

const favoriteCheckFailures = {
  invalid_response: 'Die Antwort von Vinted konnte nicht verarbeitet werden. Prüfe Dein Postfach.',
  favorite_preflight_invalid_response:
    'Vinted hat bei der Prüfung vor dem Versand unerwartete Daten geliefert.',
  favorite_preflight_unavailable: 'Die Verbindung zu Vinted ist vor dem Versand abgebrochen.',
  challenge_required:
    'Vinted verlangt eine zusätzliche Prüfung. Öffne Vinted im verknüpften Browserprofil.',
};

const offerFailureLabels: Readonly<Record<string, string>> = {
  ...favoriteCheckFailures,
  missing_transaction: 'Für dieses Gespräch fehlt die Zuordnung zu einem Vinted-Angebot.',
  inactive_item: 'Der Artikel ist nicht mehr für ein Angebot verfügbar.',
  invalid_price: 'Der berechnete Angebotspreis liegt außerhalb unserer zulässigen Preisgrenzen.',
  transaction_changed:
    'Das zugehörige Vinted-Gespräch hat sich geändert. Das geplante Angebot wurde ausgelassen.',
  price_changed: 'Der Artikelpreis hat sich geändert. Das geplante Angebot wurde ausgelassen.',
  configuration_changed:
    'Deine Nachrichteneinstellungen haben sich geändert. Das geplante Angebot wurde angehalten.',
  timeout:
    'Die Antwort auf das Angebot hat zu lange gedauert. Prüfe auf Vinted, ob das Angebot angekommen ist.',
  provider_rejected: 'Vinted hat das Angebot abgelehnt.',
  provider_unavailable: 'Der Vinted-Dienst für Angebote ist vorübergehend nicht verfügbar.',
  auth: 'Die Freigabe für dieses Angebot konnte nicht bestätigt werden. Prüfe Deine Kontoverbindung.',
  identity: 'Das angemeldete Vinted-Konto passt nicht zu diesem Auftrag. Prüfe das Browserprofil.',
  login: 'Melde Dich im verknüpften Browserprofil wieder bei Vinted an.',
  interaction: 'Vinted verlangt eine Bestätigung durch Dich. Öffne das Gespräch auf Vinted.',
  verification:
    'Vinted verlangt eine zusätzliche Prüfung. Öffne Vinted im verknüpften Browserprofil.',
  session_blocked: 'Die Vinted-Sitzung konnte nicht verwendet werden. Prüfe Deine Kontoverbindung.',
  identity_changed:
    'Das angemeldete Vinted-Konto passt nicht zu diesem Auftrag. Prüfe das Browserprofil.',
  login_required: 'Melde Dich im verknüpften Browserprofil wieder bei Vinted an.',
  interaction_required:
    'Vinted verlangt eine Bestätigung durch Dich. Öffne Vinted im verknüpften Browserprofil.',
  verification_required:
    'Vinted verlangt eine zusätzliche Prüfung. Öffne Vinted im verknüpften Browserprofil.',
  interrupted: 'Die Verarbeitung des Angebots wurde unterbrochen. Prüfe das Gespräch auf Vinted.',
  rate_limited: 'Vinted verlangt eine Wartezeit. Prüfe das Gespräch auf Vinted.',
  unavailable: 'Vinted war für diesen Angebotsversand nicht erreichbar.',
  offer_unconfirmed:
    'Der Angebotsversand wurde nicht eindeutig bestätigt. Prüfe das Gespräch auf Vinted.',
};

const messageFailureLabels: Readonly<Record<string, string>> = {
  ...favoriteCheckFailures,
  discount_unavailable: 'Für den Artikel konnte kein gültiger Rabatt eingesetzt werden.',
  invalid_template: 'Der Text ist nach dem Einsetzen der Platzhalter zu lang.',
  source_partial:
    'Die Prüfung des Kleiderschranks oder Postfachs war unvollständig. Es wurde keine Nachricht gesendet.',
  unread_support_chat:
    'In Deinem Vinted-Postfach liegt eine ungelesene Nachricht ohne erkennbaren Absender, meist vom Vinted-Support. Öffne sie, damit neue Favoriten wieder angeschrieben werden.',
  expired: 'Die Nachricht konnte nicht innerhalb eines Tages gesendet werden und entfällt.',
  inactive_item: 'Der Artikel ist nicht mehr aktiv.',
  login_required: 'Melde Dich im verknüpften Browserprofil wieder bei Vinted an.',
  rate_limited: 'Vinted verlangt eine Wartezeit.',
  provider_unavailable: 'Vinted war für diesen Versand nicht erreichbar.',
  favorite_identity_rejected: 'Vinted hat die Kontoprüfung abgelehnt.',
  favorite_wardrobe_rejected: 'Vinted hat die Prüfung Deines Artikels abgelehnt.',
  favorite_inbox_rejected: 'Vinted hat die Prüfung Deines Postfachs abgelehnt.',
  favorite_create_rejected: 'Vinted hat das Anlegen des Gesprächs abgelehnt.',
  favorite_conversation_rejected: 'Vinted hat den Abruf des Gesprächs abgelehnt.',
  favorite_reply_rejected: 'Vinted hat das Senden der Nachricht abgelehnt.',
  reply_not_allowed: 'In diesem Gespräch erlaubt Vinted keine Antwort.',
  conversation_unconfirmed:
    'Das neue Vinted-Gespräch konnte nicht eindeutig bestätigt werden. Prüfe das Postfach auf Vinted.',
  reply_unconfirmed:
    'Der Versand konnte nicht eindeutig bestätigt werden. Prüfe das Gespräch auf Vinted.',
};

export type FavoriteHistoryFilter = 'all' | 'sent' | 'failed';
const historyStates: Readonly<
  Record<
    FavoriteMessageEvent['state'],
    { label: string; tone: BadgeTone; filter: FavoriteHistoryFilter | null }
  >
> = {
  queued: { label: 'Wartet', tone: 'info', filter: null },
  claimed: { label: 'Wartet', tone: 'info', filter: null },
  sending: { label: 'Wartet', tone: 'info', filter: null },
  sent: { label: 'Gesendet', tone: 'success', filter: 'sent' },
  failed: { label: 'Fehler', tone: 'critical', filter: 'failed' },
  outcome_unknown: { label: 'Unklar', tone: 'caution', filter: 'failed' },
  skipped: { label: 'Ausgelassen', tone: 'neutral', filter: null },
  cancelled: { label: 'Abgebrochen', tone: 'neutral', filter: null },
};

const textControl = (text = '') =>
  new FormControl(text, {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(2000)],
  });
function ruleForm(rule?: FavoriteMessageRule) {
  return new FormGroup({
    name: new FormControl(rule?.name ?? 'Neue Regel', { nonNullable: true }),
    startHour: new FormControl<number | null>(rule?.startHour ?? null),
    endHour: new FormControl<number | null>(rule?.endHour ?? null),
    days: new FormArray(
      Array.from(
        { length: 7 },
        (_, index) =>
          new FormControl(rule?.days.includes(index + 1) ?? false, { nonNullable: true }),
      ),
    ),
    minPrice: new FormControl<number | null>(rule?.minPrice ?? null),
    maxPrice: new FormControl<number | null>(rule?.maxPrice ?? null),
    templates: new FormArray(
      (rule?.templates ?? ['']).map((text) =>
        textControl(showMessagePlaceholders(text, favoriteMessagePlaceholders)),
      ),
    ),
  });
}
type RuleForm = ReturnType<typeof ruleForm>;
const dayNames = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
@Component({
  selector: 'app-vinted-favorite-messages',
  templateUrl: './vinted-favorite-messages.component.html',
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
export class VintedFavoriteMessagesComponent {
  readonly store = inject(MarketplaceAccountStore);
  private readonly api = inject(VintedFavoriteMessageApiService);
  private readonly preparedReads = inject(PreparedReadService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly errorToast = signal<number | null>(null);
  private readonly workspace = inject(WorkspaceService);
  private readonly extension = inject(VintedLocalExtensionBridge, { optional: true });
  readonly settings = signal<FavoriteMessageSettings | null>(null);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly saved = signal(false);
  readonly days = dayNames;
  readonly placeholders = favoriteMessagePlaceholders;
  readonly placeholderLabel = placeholderLabel;
  readonly activeTab = signal<'settings' | 'history'>('settings');
  readonly historyOptions = [
    { value: 'all', label: 'Alle' },
    { value: 'sent', label: 'Gesendet' },
    { value: 'failed', label: 'Fehler' },
  ] as const;
  readonly historyFilter = signal<FavoriteHistoryFilter>('all');
  readonly historyPage = signal(1);
  readonly historyPageSize = 10;
  readonly expandedEventId = signal<string | null>(null);
  private readonly openRules = signal<ReadonlySet<RuleForm>>(new Set());
  private readonly caret = new MessageTextCaret<FormControl<string>>();
  readonly stateLabels = favoriteMessageStateLabels;
  readonly offerStateLabels = favoriteOfferStateLabels;
  readonly connectedAccounts = computed(() =>
    this.store
      .connections()
      .filter(
        (account) =>
          account.workspaceId === this.workspace.currentWorkspace()?.id &&
          account.marketplace === 'vinted' &&
          account.status === 'connected',
      ),
  );
  readonly hasLocalConnectedAccount = computed(() =>
    this.connectedAccounts().some((account) => account.executionMode === 'local'),
  );
  // Nur eine installierte Erweiterung ohne Versand über die Kontoverbindung braucht ein Update.
  readonly localExtensionUpdateRequired = computed(
    () =>
      this.hasLocalConnectedAccount() &&
      !!this.extension?.installed() &&
      !this.extension.connectionMessageSendAvailable(),
  );
  readonly formId = 'vinted-favorite-settings';
  readonly offerTypeOptions = [
    { value: 'percentage', label: '%' },
    { value: 'amount', label: '€' },
  ];
  readonly removeIcon = LucideX;
  readonly upIcon = LucideArrowUp;
  readonly downIcon = LucideArrowDown;
  readonly openIcon = LucideChevronDown;
  readonly closedIcon = LucideChevronRight;
  readonly form = new FormGroup({
    enabled: new FormControl(false, { nonNullable: true }),
    excludedConnectionIds: new FormControl<readonly string[]>([], { nonNullable: true }),
    offerEnabled: new FormControl(false, { nonNullable: true }),
    offerType: new FormControl<FavoriteOfferConfig['type']>('amount', { nonNullable: true }),
    offerValue: new FormControl<number | null>(5),
    templates: new FormArray([
      textControl(
        'Hallo! Danke für Dein Interesse an {Artikel}. Wenn Du Fragen hast, schreib mir gerne. 😊',
      ),
    ]),
    rules: new FormArray<ReturnType<typeof ruleForm>>([]),
    delayMinutes: new FormControl<number | null>(0),
  });
  private readonly formValues = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });
  private readonly savedForm = signal('');
  readonly hasChanges = computed(() => {
    this.formValues();
    return this.formSnapshot() !== this.savedForm();
  });
  readonly canSave = computed(
    () => !!this.settings() && (this.hasChanges() || !!this.settings()?.legacy),
  );

  readonly failedEventCount = computed(
    () =>
      (this.settings()?.events ?? []).filter(
        (event) => historyStates[event.state].filter === 'failed',
      ).length,
  );
  readonly tabs = computed<readonly SegmentedTab[]>(() => [
    { value: 'settings', label: 'Einstellungen' },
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

  readonly offerPreviewPriceCents = computed(() => {
    const values = this.formValues();
    return values.offerEnabled
      ? favoriteOfferPriceCents(4000, {
          type: values.offerType ?? 'amount',
          value: values.offerValue ?? -1,
        })
      : null;
  });
  readonly offerInvalid = computed(() => {
    const values = this.formValues();
    return (
      !!values.offerEnabled &&
      !validateFavoriteOffer({ type: values.offerType, value: values.offerValue })
    );
  });
  readonly offerValidationMessage = computed(() => {
    const values = this.formValues();
    if (!values.offerEnabled) return null;
    if (this.offerInvalid())
      return values.offerType === 'percentage'
        ? 'Gib einen Nachlass von 1 bis 50 Prozent mit höchstens zwei Dezimalstellen ein.'
        : 'Gib einen positiven Nachlass in Euro mit höchstens zwei Dezimalstellen ein.';
    return this.offerPreviewPriceCents() === null
      ? 'Beim Beispielpreis von 40 € wäre dieser Nachlass zu hoch. Ein Angebot muss mindestens die Hälfte des aktuellen Artikelpreises betragen.'
      : null;
  });
  private readonly offerPriceFormatter = new Intl.NumberFormat('de-DE', {
    style: 'currency',
    currency: 'EUR',
  });
  private revision = 0;
  private readonly context = computed(() => {
    const user = this.auth.currentUser();
    const workspace = this.workspace.currentWorkspace();
    return user && workspace && !workspace.archived_at && this.store.canManage()
      ? JSON.stringify([user.id, workspace.id])
      : null;
  });
  private destroyed = false;

  constructor() {
    effect(() => {
      const context = this.context();
      untracked(() => {
        this.revision++;
        this.settings.set(null);
        this.showError(null);
        this.saved.set(false);
        this.busy.set(false);
        this.loading.set(!!context);
        this.applyConfig(null, false);
        if (context) void this.reload(false, true);
      });
    });
    effect(() => {
      // Den Erweiterungsstand nur abfragen, wenn ein lokales Konto ihn tatsächlich nutzt.
      if (this.hasLocalConnectedAccount()) untracked(() => this.extension?.checkInstallation());
    });
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden' && !this.busy()) void this.reload(true);
    }, 60_000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      this.showError(null);
      this.destroyed = true;
      this.revision++;
    });
  }
  selectTab(value: string): void {
    if (value === 'settings' || value === 'history') this.activeTab.set(value);
  }
  setHistoryFilter(filter: FavoriteHistoryFilter): void {
    this.historyFilter.set(filter);
    this.historyPage.set(1);
    this.expandedEventId.set(null);
  }
  toggleEvent(id: string): void {
    this.expandedEventId.update((current) => (current === id ? null : id));
  }
  historyState(event: FavoriteMessageEvent) {
    return historyStates[event.state];
  }
  messageFailureReason(event: FavoriteMessageEvent): string | null {
    if (event.state !== 'failed' && event.state !== 'outcome_unknown') return null;
    if (event.state === 'outcome_unknown')
      return 'Der Versand wurde nicht eindeutig bestätigt. Prüfe das Gespräch auf Vinted.';
    return (
      (event.errorCode && Object.hasOwn(messageFailureLabels, event.errorCode)
        ? messageFailureLabels[event.errorCode]
        : null) ?? 'Die Nachricht konnte nicht gesendet werden.'
    );
  }
  isRuleOpen(rule: RuleForm): boolean {
    return this.openRules().has(rule);
  }
  toggleRule(rule: RuleForm): void {
    this.openRules.update((rules) => {
      const next = new Set(rules);
      if (next.has(rule)) next.delete(rule);
      else next.add(rule);
      return next;
    });
  }
  toggleDay(rule: RuleForm, index: number): void {
    const day = rule.controls.days.at(index);
    day.setValue(!day.value);
    this.form.markAsDirty();
  }
  /** Kurzfassung einer Regel für die zugeklappte Zeile, z. B. „Mo–Fr“, „18–23 Uhr“. */
  ruleSummary(rule: RuleForm): string[] {
    const value = rule.getRawValue();
    const selected = value.days.flatMap((on, index) => (on ? [index] : []));
    const consecutive =
      selected.length > 2 &&
      selected.every((day, index) => index === 0 || day === selected[index - 1] + 1);
    const days =
      selected.length === 0 || selected.length === 7
        ? 'jeden Tag'
        : consecutive
          ? `${dayNames[selected[0]]}–${dayNames[selected[selected.length - 1]]}`
          : selected.map((day) => dayNames[day]).join(', ');
    const hours =
      value.startHour !== null && value.endHour !== null
        ? `${value.startHour}–${value.endHour} Uhr`
        : null;
    const euro = (amount: number) => this.offerPriceFormatter.format(amount);
    const price =
      value.minPrice !== null && value.maxPrice !== null
        ? `${euro(value.minPrice)} – ${euro(value.maxPrice)}`
        : value.minPrice !== null
          ? `ab ${euro(value.minPrice)}`
          : value.maxPrice !== null
            ? `bis ${euro(value.maxPrice)}`
            : null;
    const texts = value.templates.length === 1 ? '1 Text' : `${value.templates.length} Texte`;
    return [days, hours, price, texts].filter((part): part is string => !!part);
  }
  rememberCaret(control: FormControl<string>, event: FocusEvent): void {
    this.caret.remember(control, event);
  }
  insertPlaceholder(placeholder: MessagePlaceholder, fallback: FormControl<string>): void {
    this.caret.insert(placeholder, fallback);
    this.form.markAsDirty();
  }
  discard(): void {
    const settings = this.settings();
    if (settings) this.applySettings(settings);
    else this.applyConfig(null, false);
  }
  addTemplate(templates: FormArray<FormControl<string>>): void {
    if (templates.length < 10) {
      templates.push(textControl());
      this.form.markAsDirty();
    }
  }
  addRule(): void {
    if (this.form.controls.rules.length < 20) {
      const rule = ruleForm();
      this.form.controls.rules.push(rule);
      this.openRules.update((rules) => new Set(rules).add(rule));
      this.form.markAsDirty();
    }
  }
  removeTemplate(templates: FormArray<FormControl<string>>, index: number): void {
    if (templates.length > 1) {
      templates.removeAt(index);
      this.caret.reset();
      this.form.markAsDirty();
    }
  }
  removeRule(index: number): void {
    this.form.controls.rules.removeAt(index);
    this.caret.reset();
    this.form.markAsDirty();
  }
  moveRule(index: number, offset: number): void {
    const rules = this.form.controls.rules;
    if (index + offset < 0 || index + offset >= rules.length) return;
    const rule = rules.at(index);
    rules.removeAt(index);
    rules.insert(index + offset, rule);
    this.form.markAsDirty();
  }
  async reload(background = false, opening = false): Promise<void> {
    const workspaceId = this.workspace.currentWorkspace()?.id;
    const context = this.context();
    if (!workspaceId || !context || this.busy() || this.destroyed) return;
    const revision = ++this.revision;
    if (!background) {
      this.loading.set(true);
      this.showError(null);
    }
    try {
      const key = vintedPreparedReadKeys.favoriteMessages(workspaceId);
      const read = () => this.api.read(workspaceId);
      // Nur beim Öffnen gilt der vorbereitete Stand; später wird immer neu gelesen.
      const settings = opening
        ? (this.preparedReads.take<FavoriteMessageSettings>(key)?.value ??
          (await this.preparedReads.read(key, read)))
        : await read();
      if (!this.isCurrent(context, revision)) return;
      const previous = this.settings();
      if (this.hasChanges() && previous) {
        this.settings.set({
          ...previous,
          active: settings.active,
          lastCheckedAt: settings.lastCheckedAt,
          events: settings.events,
        });
      } else {
        this.settings.set(settings);
        this.applySettings(settings);
      }
    } catch (error) {
      if (this.isCurrent(context, revision)) this.showError(this.errorText(error));
    } finally {
      if (this.isCurrent(context, revision)) this.loading.set(false);
    }
  }
  setAccountIncluded(connectionId: string, included: boolean): void {
    if (!this.connectedAccounts().some((account) => account.connectionId === connectionId)) return;
    const excluded = new Set(this.form.controls.excludedConnectionIds.value);
    if (included) excluded.delete(connectionId);
    else excluded.add(connectionId);
    this.form.controls.excludedConnectionIds.setValue([...excluded].sort());
  }
  async save(): Promise<void> {
    const settings = this.settings();
    const context = this.context();
    if (!settings || !context || !this.canSave() || this.busy() || this.loading()) return;
    const values = this.form.getRawValue();
    const offer: FavoriteOfferConfig | null = values.offerEnabled
      ? { type: values.offerType, value: values.offerValue ?? -1 }
      : null;
    if (offer && !validateFavoriteOffer(offer)) {
      this.showError(
        values.offerType === 'percentage'
          ? 'Prüfe Deinen Nachlass: 1 bis 50 Prozent mit höchstens zwei Dezimalstellen.'
          : 'Prüfe Deinen Nachlass: ein positiver Eurobetrag mit höchstens zwei Dezimalstellen.',
      );
      return;
    }
    const config: FavoriteMessageConfig = {
      offer,
      ...(values.excludedConnectionIds.length || settings.config?.excludedConnectionIds
        ? { excludedConnectionIds: values.excludedConnectionIds }
        : {}),
      templates: values.templates.map((text) =>
        storeMessagePlaceholders(text, favoriteMessagePlaceholders),
      ),
      delayMinutes: values.delayMinutes ?? -1,
      timezone: 'Europe/Berlin',
      rules: values.rules.map((rule) => ({
        ...rule,
        days: rule.days.flatMap((selected, index) => (selected ? [index + 1] : [])),
        templates: rule.templates.map((text) =>
          storeMessagePlaceholders(text, favoriteMessagePlaceholders),
        ),
      })),
    };
    if (!validateFavoriteMessageConfig(config)) {
      this.showError(
        'Prüfe Deine Texte, Stunden und Preisgrenzen. Ein Zeitfenster braucht eine Start- und Endstunde.',
      );
      return;
    }
    const revision = ++this.revision;
    this.busy.set(true);
    this.showError(null);
    this.saved.set(false);
    try {
      const saved = await this.api.save(settings, values.enabled, config);
      if (!this.isCurrent(context, revision)) return;
      this.settings.set(saved);
      this.applySettings(saved);
      this.saved.set(true);
    } catch (error) {
      if (this.isCurrent(context, revision)) this.showError(this.errorText(error));
    } finally {
      if (this.isCurrent(context, revision)) this.busy.set(false);
    }
  }
  private showError(message: string | null): void {
    const previous = this.errorToast();
    if (previous !== null) this.toast.dismiss(previous);
    this.error.set(message);
    this.errorToast.set(message ? this.toast.error(message) : null);
  }
  private formSnapshot(): string {
    const { offerEnabled, offerType, offerValue, ...rules } = this.form.getRawValue();
    return JSON.stringify({
      ...rules,
      offer: offerEnabled ? { type: offerType, value: offerValue } : null,
    });
  }
  private applySettings(settings: FavoriteMessageSettings): void {
    this.applyConfig(settings.config, settings.enabled);
  }
  private applyConfig(storedConfig: FavoriteMessageConfig | null, enabled: boolean): void {
    const config = storedConfig ?? {
      templates: [
        'Hallo! Danke für Dein Interesse an {article}. Wenn Du Fragen hast, schreib mir gerne. 😊',
      ],
      rules: [],
      delayMinutes: 0,
    };
    this.form.controls.templates.clear();
    config.templates.forEach((text) =>
      this.form.controls.templates.push(
        textControl(showMessagePlaceholders(text, favoriteMessagePlaceholders)),
      ),
    );
    this.caret.reset();
    this.openRules.set(new Set());
    this.form.controls.rules.clear();
    config.rules.forEach((rule) => this.form.controls.rules.push(ruleForm(rule)));
    this.form.controls.enabled.setValue(enabled);
    this.form.controls.excludedConnectionIds.setValue(
      [...(storedConfig?.excludedConnectionIds ?? [])].sort(),
    );
    const offer = storedConfig?.offer;
    this.form.controls.offerEnabled.setValue(!!offer);
    this.form.controls.offerType.setValue(offer?.type ?? 'amount');
    this.form.controls.offerValue.setValue(offer?.value ?? 5);
    this.form.controls.delayMinutes.setValue(config.delayMinutes);
    this.savedForm.set(this.formSnapshot());
    this.form.markAsPristine();
  }
  formatOfferPrice(priceCents: number): string {
    return this.offerPriceFormatter.format(priceCents / 100);
  }
  offerFailureReason(errorCode: string | null | undefined): string | null {
    if (!errorCode) return null;
    const reason = Object.hasOwn(offerFailureLabels, errorCode)
      ? offerFailureLabels[errorCode]
      : null;
    return reason ?? 'Der genaue Angebotsgrund ist nicht verfügbar. Prüfe das Gespräch auf Vinted.';
  }
  private isCurrent(context: string, revision: number): boolean {
    return !this.destroyed && this.context() === context && this.revision === revision;
  }
  private errorText(error: unknown): string {
    return error instanceof Error
      ? error.message
      : 'Favoritennachrichten konnten nicht gespeichert werden.';
  }
}
