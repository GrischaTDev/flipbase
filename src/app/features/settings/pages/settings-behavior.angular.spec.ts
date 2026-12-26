import '@angular/compiler';
import {
  signal,
  ɵresolveComponentResources,
  ɵɵqueryAdvance,
  ɵɵviewQuerySignal,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { readFile } from 'node:fs/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  UserProfile,
  Workspace,
  WorkspaceInvite,
  WorkspaceMember,
  WorkspaceRole,
} from '../../../core/models/flipbase.models';
import { CarrierConfig } from '../../../core/models/fulfillment.models';
import { PaymentGatewayConfig } from '../../../core/models/store.models';
import { WebhookConfig } from '../../../core/models/webhook.models';
import { AuthService } from '../../../core/services/auth.service';
import { ProfileAvatarService } from '../../../core/services/profile-avatar.service';
import {
  NotificationSoundKind,
  NotificationSoundPreviewResult,
  NotificationSoundService,
} from '../../../core/services/notification-sound.service';

import { FulfillmentService } from '../../../core/services/fulfillment.service';

import { StoreService } from '../../../core/services/store.service';
import { SyncStatusService } from '../../../core/services/sync-status.service';
import { WebPushService, WebPushSettings } from '../../../core/services/web-push.service';
import { WebhookService } from '../../../core/services/webhook.service';
import { WorkspaceMemberService } from '../../../core/services/workspace-member.service';
import { WorkspaceService } from '../../../core/services/workspace.service';
import { WorkspaceShopService } from '../../../core/services/workspace-shop.service';
import { CompanyProfileService } from '../../../core/services/company-profile.service';
import { CompanyBankAccount } from '../../../core/models/company-store.models';
import { companyProfileFixture } from '../../../../test-support/company-document.fixture';
import { ConfirmDialogService } from '../../../shared/components/confirm-dialog/confirm-dialog.service';
import { CustomCheckboxComponent } from '../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { ToastService, ToastType } from '../../../shared/components/toast/toast.service';
import { TextFieldComponent } from '../../../shared/components/text-field/text-field.component';
import { NumberInputComponent } from '../../../shared/components/number-input/number-input.component';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CardComponent } from '../../../shared/components/card/card.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { ModalDialogDirective } from '../../../shared/directives/modal-dialog.directive';
import { AccountSettingsComponent } from './account-settings/account-settings.component';

import { NotificationSettingsComponent } from './notification-settings/notification-settings.component';
import { ShippingSettingsComponent } from './shipping-settings/shipping-settings.component';
import { StoreSettingsComponent } from './store-settings/store-settings.component';
import { TeamSettingsComponent } from './team-settings/team-settings.component';
import { DealCriteriaCardComponent } from '../components/deal-criteria-card/deal-criteria-card.component';

interface MutationResult {
  readonly data: unknown;
  readonly error: unknown;
  readonly reportedBySyncStatus: boolean;
}

/**
 * Der Vitest-Fallback sieht Signal-Inputs, Model-Ausgänge und die Signal-ViewQuery
 * von Kindkomponenten ohne das Angular-Build-Plugin nicht. Die Snapshots begrenzen
 * die notwendige Bridge auf diese isolierte Datei und stellen jedes Metadatum danach
 * wieder her.
 */
interface AngularBindingMetadata {
  inputs: Record<string, unknown>;
  declaredInputs: Record<string, string>;
  outputs: Record<string, string>;
}

type AngularViewQuery = (renderFlags: number, context: unknown) => void;

let selectMetadataSnapshot: AngularBindingMetadata | null = null;
let checkboxMetadataSnapshot: AngularBindingMetadata | null = null;
let textFieldMetadataSnapshot: AngularBindingMetadata | null = null;
let numberInputMetadataSnapshot: AngularBindingMetadata | null = null;
let badgeMetadataSnapshot: AngularBindingMetadata | null = null;
let buttonMetadataSnapshot: AngularBindingMetadata | null = null;
let cardMetadataSnapshot: AngularBindingMetadata | null = null;
let modalShellMetadataSnapshot: AngularBindingMetadata | null = null;
let modalDialogMetadataSnapshot: AngularBindingMetadata | null = null;
let selectViewQuerySnapshot: AngularViewQuery | null | undefined;

const resourceFiles: Readonly<Record<string, string>> = {
  'ebay-account.component.html':
    '../../marketplaces/components/ebay-account/ebay-account.component.html',
  'ebay-traffic-overview.component.html':
    '../../marketplaces/components/ebay-traffic-overview/ebay-traffic-overview.component.html',
  'ebay-listing-performance.component.html':
    '../../marketplaces/components/ebay-listing-performance/ebay-listing-performance.component.html',
  'ebay-article-mapping.component.html':
    '../../marketplaces/components/ebay-article-mapping/ebay-article-mapping.component.html',
  'article-picker.component.html':
    '../../../shared/components/article-picker/article-picker.component.html',
  'product-thumbnail.component.html':
    '../../../shared/components/product-thumbnail/product-thumbnail.component.html',
  'product-thumbnail.component.scss':
    '../../../shared/components/product-thumbnail/product-thumbnail.component.scss',
  'custom-search-input.component.html':
    '../../../shared/components/custom-search-input/custom-search-input.component.html',
  'data-table.component.html': '../../../shared/components/data-table/data-table.component.html',
  'page-header.component.html': '../../../shared/components/page-header/page-header.component.html',
  'page-header.component.scss': '../../../shared/components/page-header/page-header.component.scss',
  'table-column-menu.component.html':
    '../../../shared/components/table-column-menu/table-column-menu.component.html',
  'table-column-menu.component.scss':
    '../../../shared/components/table-column-menu/table-column-menu.component.scss',
  'account-settings.component.html': './account-settings/account-settings.component.html',

  'notification-settings.component.html':
    './notification-settings/notification-settings.component.html',
  'shipping-settings.component.html': './shipping-settings/shipping-settings.component.html',
  'store-settings.component.html': './store-settings/store-settings.component.html',
  'segmented-tabs.component.html':
    '../../../shared/components/segmented-tabs/segmented-tabs.component.html',
  'segmented-choice.component.html':
    '../../../shared/components/segmented-choice/segmented-choice.component.html',
  'team-settings.component.html': './team-settings/team-settings.component.html',
  'deal-criteria-card.component.html':
    '../components/deal-criteria-card/deal-criteria-card.component.html',
  'custom-checkbox.component.html':
    '../../../shared/components/custom-checkbox/custom-checkbox.component.html',
  'custom-checkbox.component.scss':
    '../../../shared/components/custom-checkbox/custom-checkbox.component.scss',
  'custom-select.component.html':
    '../../../shared/components/custom-select/custom-select.component.html',
  'custom-select.component.scss':
    '../../../shared/components/custom-select/custom-select.component.scss',
  'badge.component.html': '../../../shared/components/badge/badge.component.html',
  'badge.component.scss': '../../../shared/components/badge/badge.component.scss',
  'card.component.html': '../../../shared/components/card/card.component.html',
  'card.component.scss': '../../../shared/components/card/card.component.scss',
  'text-field.component.html': '../../../shared/components/text-field/text-field.component.html',
  'text-field.component.scss': '../../../shared/components/text-field/text-field.component.scss',
  'number-input.component.html':
    '../../../shared/components/number-input/number-input.component.html',
  'number-input.component.scss':
    '../../../shared/components/number-input/number-input.component.scss',
  'button.component.html': '../../../shared/components/button/button.component.html',
  'button.component.scss': '../../../shared/components/button/button.component.scss',
  'modal-shell.component.html': '../../../shared/components/modal-shell/modal-shell.component.html',
  'modal-shell.component.scss': '../../../shared/components/modal-shell/modal-shell.component.scss',
};

import { prepareMarketplaceRendering } from '../../../../../e2e/support/marketplace-rendering';
import { SegmentedChoiceComponent } from '../../../shared/components/segmented-choice/segmented-choice.component';
import { SegmentedTabsComponent } from '../../../shared/components/segmented-tabs/segmented-tabs.component';
let restoreTeamRendering: (() => void) | undefined;
beforeAll(async () => {
  await ɵresolveComponentResources((url) => {
    const fileName = url.split('/').at(-1)?.replace(/^\.\//, '') ?? '';
    const resource = resourceFiles[fileName];
    if (!resource) throw new Error(`Unbekannte Angular-Ressource im Settings-Test: ${url}`);
    return readFile(new URL(resource, import.meta.url), 'utf8');
  });

  restoreTeamRendering = await prepareMarketplaceRendering([
    {
      type: SegmentedChoiceComponent,
      path: 'src/app/shared/components/segmented-choice/segmented-choice.component.ts',
    },
    {
      type: SegmentedTabsComponent,
      path: 'src/app/shared/components/segmented-tabs/segmented-tabs.component.ts',
    },
  ]);
  const selectMetadata = (
    CustomSelectComponent as unknown as {
      ɵcmp: AngularBindingMetadata & { viewQuery: AngularViewQuery | null };
    }
  ).ɵcmp;
  selectMetadataSnapshot = {
    inputs: selectMetadata.inputs,
    declaredInputs: selectMetadata.declaredInputs,
    outputs: selectMetadata.outputs,
  };
  selectViewQuerySnapshot = selectMetadata.viewQuery;
  selectMetadata.inputs = {
    ...selectMetadata.inputs,
    searchable: ['searchable', 1, null],
    emptyLabel: ['emptyLabel', 1, null],
    leadingIcon: ['leadingIcon', 1, null],
    label: ['label', 1, null],
    required: ['required', 1, null],
    options: ['options', 1, null],
    value: ['value', 1, null],
    placeholder: ['placeholder', 1, null],
    variant: ['variant', 1, null],
    size: ['size', 1, null],
    disabled: ['disabled', 1, null],
    widthClass: ['widthClass', 1, null],
    openDirection: ['openDirection', 1, null],
    ariaLabel: ['ariaLabel', 1, null],
    triggerId: ['triggerId', 1, null],
  };
  selectMetadata.declaredInputs = {
    ...selectMetadata.declaredInputs,
    searchable: 'searchable',
    emptyLabel: 'emptyLabel',
    leadingIcon: 'leadingIcon',
    label: 'label',
    required: 'required',
    options: 'options',
    value: 'value',
    placeholder: 'placeholder',
    variant: 'variant',
    size: 'size',
    disabled: 'disabled',
    widthClass: 'widthClass',
    openDirection: 'openDirection',
    ariaLabel: 'ariaLabel',
    triggerId: 'triggerId',
  };
  selectMetadata.outputs = {
    ...selectMetadata.outputs,
    queryChange: 'queryChange',
    valueChange: 'value',
  };
  selectMetadata.viewQuery = (renderFlags, context) => {
    const component = context as {
      trigger: Parameters<typeof ɵɵviewQuerySignal>[0];
      panel: Parameters<typeof ɵɵviewQuerySignal>[0];
    };
    if (renderFlags & 1) {
      ɵɵviewQuerySignal(component.trigger, ['trigger'], 5);
      ɵɵviewQuerySignal(component.panel, ['panel'], 5);
    }
    if (renderFlags & 2) ɵɵqueryAdvance(2);
  };

  const checkboxMetadata = (CustomCheckboxComponent as unknown as { ɵcmp: AngularBindingMetadata })
    .ɵcmp;
  checkboxMetadataSnapshot = {
    inputs: checkboxMetadata.inputs,
    declaredInputs: checkboxMetadata.declaredInputs,
    outputs: checkboxMetadata.outputs,
  };
  checkboxMetadata.inputs = {
    ...checkboxMetadata.inputs,
    checked: ['checked', 1, null],
    indeterminate: ['indeterminate', 1, null],
    label: ['label', 1, null],
    disabled: ['disabled', 1, null],
    size: ['size', 1, null],
    color: ['color', 1, null],
    ariaLabel: ['ariaLabel', 1, null],
    id: ['id', 1, null],
  };
  checkboxMetadata.declaredInputs = {
    ...checkboxMetadata.declaredInputs,
    checked: 'checked',
    indeterminate: 'indeterminate',
    label: 'label',
    disabled: 'disabled',
    size: 'size',
    color: 'color',
    ariaLabel: 'ariaLabel',
    id: 'id',
  };
  checkboxMetadata.outputs = {
    ...checkboxMetadata.outputs,
    checkedChange: 'checked',
  };

  const textFieldMetadata = (TextFieldComponent as unknown as { ɵcmp: AngularBindingMetadata })
    .ɵcmp;
  textFieldMetadataSnapshot = {
    inputs: textFieldMetadata.inputs,
    declaredInputs: textFieldMetadata.declaredInputs,
    outputs: textFieldMetadata.outputs,
  };
  textFieldMetadata.inputs = {
    ...textFieldMetadata.inputs,
    clearable: ['clearable', 1, null],
    prefixIcon: ['prefixIcon', 1, null],
    label: ['label', 1, null],
    labelHidden: ['labelHidden', 1, null],
    placeholder: ['placeholder', 1, null],
    type: ['type', 1, null],
    multiline: ['multiline', 1, null],
    tabularNumbers: ['tabularNumbers', 1, null],
    error: ['error', 1, null],
    helpText: ['helpText', 1, null],
    disabled: ['disabled', 1, null],
    id: ['id', 1, null],
    ariaLabel: ['ariaLabel', 1, null],
    autocomplete: ['autocomplete', 1, null],
    required: ['required', 1, null],
    revealable: ['revealable', 1, null],
    maxLength: ['maxLength', 1, null],
  };
  textFieldMetadata.declaredInputs = {
    ...textFieldMetadata.declaredInputs,
    clearable: 'clearable',
    prefixIcon: 'prefixIcon',
    label: 'label',
    labelHidden: 'labelHidden',
    placeholder: 'placeholder',
    type: 'type',
    multiline: 'multiline',
    tabularNumbers: 'tabularNumbers',
    error: 'error',
    helpText: 'helpText',
    disabled: 'disabled',
    id: 'id',
    ariaLabel: 'ariaLabel',
    autocomplete: 'autocomplete',
    required: 'required',
    revealable: 'revealable',
    maxLength: 'maxLength',
  };

  const numberMetadata = (NumberInputComponent as unknown as { ɵcmp: AngularBindingMetadata }).ɵcmp;
  numberInputMetadataSnapshot = {
    inputs: numberMetadata.inputs,
    declaredInputs: numberMetadata.declaredInputs,
    outputs: numberMetadata.outputs,
  };
  numberMetadata.inputs = {
    ...numberMetadata.inputs,
    value: ['value', 1, null],
    placeholder: ['placeholder', 1, null],
    step: ['step', 1, null],
    min: ['min', 1, null],
    max: ['max', 1, null],
    unit: ['unit', 1, null],
    id: ['id', 1, null],
    ariaLabel: ['ariaLabel', 1, null],
    ariaDescribedby: ['ariaDescribedby', 1, null],
    asCurrency: ['asCurrency', 1, null],
    disabled: ['disabled', 1, null],
    showStepper: ['showStepper', 1, null],
  };
  numberMetadata.declaredInputs = {
    ...numberMetadata.declaredInputs,
    value: 'value',
    placeholder: 'placeholder',
    step: 'step',
    min: 'min',
    max: 'max',
    unit: 'unit',
    id: 'id',
    ariaLabel: 'ariaLabel',
    ariaDescribedby: 'ariaDescribedby',
    asCurrency: 'asCurrency',
    disabled: 'disabled',
    showStepper: 'showStepper',
  };
  numberMetadata.outputs = {
    ...numberMetadata.outputs,
    valueChange: 'value',
  };

  const badgeMeta = (BadgeComponent as unknown as { ɵcmp: AngularBindingMetadata }).ɵcmp;
  badgeMetadataSnapshot = {
    inputs: badgeMeta.inputs,
    declaredInputs: badgeMeta.declaredInputs,
    outputs: badgeMeta.outputs,
  };
  badgeMeta.inputs = {
    ...badgeMeta.inputs,
    tone: ['tone', 1, null],
  };
  badgeMeta.declaredInputs = {
    ...badgeMeta.declaredInputs,
    tone: 'tone',
  };

  const cardMeta = (CardComponent as unknown as { ɵcmp: AngularBindingMetadata }).ɵcmp;
  cardMetadataSnapshot = {
    inputs: cardMeta.inputs,
    declaredInputs: cardMeta.declaredInputs,
    outputs: cardMeta.outputs,
  };
  cardMeta.inputs = {
    ...cardMeta.inputs,
    title: ['title', 1, null],
    subtitle: ['subtitle', 1, null],
    padding: ['padding', 1, null],
    rounded: ['rounded', 1, null],
  };
  cardMeta.declaredInputs = {
    ...cardMeta.declaredInputs,
    title: 'title',
    subtitle: 'subtitle',
    padding: 'padding',
    rounded: 'rounded',
  };

  const buttonMeta = (ButtonComponent as unknown as { ɵcmp: AngularBindingMetadata }).ɵcmp;
  buttonMetadataSnapshot = {
    inputs: buttonMeta.inputs,
    declaredInputs: buttonMeta.declaredInputs,
    outputs: buttonMeta.outputs,
  };
  buttonMeta.inputs = {
    ...buttonMeta.inputs,
    variant: ['variant', 1, null],
    density: ['density', 1, null],
    size: ['size', 1, null],
    loading: ['loading', 1, null],
    disabled: ['disabled', 1, null],
    icon: ['icon', 1, null],
    iconPosition: ['iconPosition', 1, null],
    iconOnly: ['iconOnly', 1, null],
    fullWidth: ['fullWidth', 1, null],
    wrapLabel: ['wrapLabel', 1, null],
    contentAlign: ['contentAlign', 1, null],
    type: ['type', 1, null],
    formId: ['formId', 1, null],
    link: ['link', 1, null],
    href: ['href', 1, null],
    target: ['target', 1, null],
    queryParams: ['queryParams', 1, null],
    ariaLabel: ['ariaLabel', 1, null],
    title: ['title', 1, null],
    ariaExpanded: ['ariaExpanded', 1, null],
    ariaPressed: ['ariaPressed', 1, null],
    ariaControls: ['ariaControls', 1, null],
    ariaHaspopup: ['ariaHaspopup', 1, null],
  };
  buttonMeta.declaredInputs = {
    ...buttonMeta.declaredInputs,
    variant: 'variant',
    density: 'density',
    size: 'size',
    loading: 'loading',
    disabled: 'disabled',
    icon: 'icon',
    iconPosition: 'iconPosition',
    iconOnly: 'iconOnly',
    fullWidth: 'fullWidth',
    wrapLabel: 'wrapLabel',
    contentAlign: 'contentAlign',
    type: 'type',
    formId: 'formId',
    link: 'link',
    href: 'href',
    target: 'target',
    queryParams: 'queryParams',
    ariaLabel: 'ariaLabel',
    title: 'title',
    ariaExpanded: 'ariaExpanded',
    ariaPressed: 'ariaPressed',
    ariaControls: 'ariaControls',
    ariaHaspopup: 'ariaHaspopup',
  };
  buttonMeta.outputs = {
    ...buttonMeta.outputs,
    clicked: 'clicked',
  };

  const modalShellMeta = (ModalShellComponent as unknown as { ɵcmp: AngularBindingMetadata }).ɵcmp;
  modalShellMetadataSnapshot = {
    inputs: modalShellMeta.inputs,
    declaredInputs: modalShellMeta.declaredInputs,
    outputs: modalShellMeta.outputs,
  };
  modalShellMeta.inputs = {
    ...modalShellMeta.inputs,
    title: ['title', 1, null],
    subtitle: ['subtitle', 1, null],
    icon: ['icon', 1, null],
    iconTone: ['iconTone', 1, null],
    size: ['size', 1, null],
    presentation: ['presentation', 1, null],
    closeOnBackdrop: ['closeOnBackdrop', 1, null],
    hasFooter: ['hasFooter', 1, null],
  };
  modalShellMeta.declaredInputs = {
    ...modalShellMeta.declaredInputs,
    title: 'title',
    subtitle: 'subtitle',
    icon: 'icon',
    iconTone: 'iconTone',
    size: 'size',
    presentation: 'presentation',
    closeOnBackdrop: 'closeOnBackdrop',
    hasFooter: 'hasFooter',
  };
  modalShellMeta.outputs = {
    ...modalShellMeta.outputs,
    closed: 'closed',
  };

  const modalDialogMeta = (ModalDialogDirective as unknown as { ɵdir: AngularBindingMetadata })
    .ɵdir;
  if (modalDialogMeta) {
    modalDialogMetadataSnapshot = {
      inputs: modalDialogMeta.inputs,
      declaredInputs: modalDialogMeta.declaredInputs,
      outputs: modalDialogMeta.outputs,
    };
    modalDialogMeta.inputs = {
      ...modalDialogMeta.inputs,
      dialogTitel: ['dialogTitel', 1, null],
      schliesstMitEscape: ['schliesstMitEscape', 1, null],
      schliesstBeiKlickAussen: ['schliesstBeiKlickAussen', 1, null],
    };
    modalDialogMeta.declaredInputs = {
      ...modalDialogMeta.declaredInputs,
      dialogTitel: 'dialogTitel',
      schliesstMitEscape: 'schliesstMitEscape',
      schliesstBeiKlickAussen: 'schliesstBeiKlickAussen',
    };
    modalDialogMeta.outputs = {
      ...modalDialogMeta.outputs,
      dialogClose: 'dialogClose',
    };
  }
});

afterAll(() => {
  restoreTeamRendering?.();
  if (selectMetadataSnapshot) {
    const metadata = (
      CustomSelectComponent as unknown as {
        ɵcmp: AngularBindingMetadata & { viewQuery: AngularViewQuery | null };
      }
    ).ɵcmp;
    metadata.inputs = selectMetadataSnapshot.inputs;
    metadata.declaredInputs = selectMetadataSnapshot.declaredInputs;
    metadata.outputs = selectMetadataSnapshot.outputs;
    metadata.viewQuery = selectViewQuerySnapshot ?? null;
    selectMetadataSnapshot = null;
    selectViewQuerySnapshot = undefined;
  }
  if (checkboxMetadataSnapshot) {
    const metadata = (
      CustomCheckboxComponent as unknown as {
        ɵcmp: AngularBindingMetadata;
      }
    ).ɵcmp;
    metadata.inputs = checkboxMetadataSnapshot.inputs;
    metadata.declaredInputs = checkboxMetadataSnapshot.declaredInputs;
    metadata.outputs = checkboxMetadataSnapshot.outputs;
    checkboxMetadataSnapshot = null;
  }
  if (textFieldMetadataSnapshot) {
    const metadata = (TextFieldComponent as unknown as { ɵcmp: AngularBindingMetadata }).ɵcmp;
    metadata.inputs = textFieldMetadataSnapshot.inputs;
    metadata.declaredInputs = textFieldMetadataSnapshot.declaredInputs;
    metadata.outputs = textFieldMetadataSnapshot.outputs;
    textFieldMetadataSnapshot = null;
  }
  if (numberInputMetadataSnapshot) {
    const metadata = (NumberInputComponent as unknown as { ɵcmp: AngularBindingMetadata }).ɵcmp;
    metadata.inputs = numberInputMetadataSnapshot.inputs;
    metadata.declaredInputs = numberInputMetadataSnapshot.declaredInputs;
    metadata.outputs = numberInputMetadataSnapshot.outputs;
    numberInputMetadataSnapshot = null;
  }
  if (badgeMetadataSnapshot) {
    const metadata = (BadgeComponent as unknown as { ɵcmp: AngularBindingMetadata }).ɵcmp;
    metadata.inputs = badgeMetadataSnapshot.inputs;
    metadata.declaredInputs = badgeMetadataSnapshot.declaredInputs;
    metadata.outputs = badgeMetadataSnapshot.outputs;
    badgeMetadataSnapshot = null;
  }
  if (cardMetadataSnapshot) {
    const metadata = (CardComponent as unknown as { ɵcmp: AngularBindingMetadata }).ɵcmp;
    metadata.inputs = cardMetadataSnapshot.inputs;
    metadata.declaredInputs = cardMetadataSnapshot.declaredInputs;
    metadata.outputs = cardMetadataSnapshot.outputs;
    cardMetadataSnapshot = null;
  }
  if (buttonMetadataSnapshot) {
    const metadata = (ButtonComponent as unknown as { ɵcmp: AngularBindingMetadata }).ɵcmp;
    metadata.inputs = buttonMetadataSnapshot.inputs;
    metadata.declaredInputs = buttonMetadataSnapshot.declaredInputs;
    metadata.outputs = buttonMetadataSnapshot.outputs;
    buttonMetadataSnapshot = null;
  }
  if (modalShellMetadataSnapshot) {
    const metadata = (ModalShellComponent as unknown as { ɵcmp: AngularBindingMetadata }).ɵcmp;
    metadata.inputs = modalShellMetadataSnapshot.inputs;
    metadata.declaredInputs = modalShellMetadataSnapshot.declaredInputs;
    metadata.outputs = modalShellMetadataSnapshot.outputs;
    modalShellMetadataSnapshot = null;
  }
  if (modalDialogMetadataSnapshot) {
    const metadata = (ModalDialogDirective as unknown as { ɵdir: AngularBindingMetadata }).ɵdir;
    metadata.inputs = modalDialogMetadataSnapshot.inputs;
    metadata.declaredInputs = modalDialogMetadataSnapshot.declaredInputs;
    metadata.outputs = modalDialogMetadataSnapshot.outputs;
    modalDialogMetadataSnapshot = null;
  }
});

beforeEach(() => vi.useFakeTimers());

afterEach(() => {
  TestBed.resetTestingModule();
  vi.clearAllTimers();
  vi.useRealTimers();
});

function workspace(id: string, name: string): Workspace {
  return {
    id,
    name,
    currency: 'EUR',
    tax_mode: 'diff_25a',
    min_roi_percent: 20,
    min_profit_amount: 10,
    created_at: '2026-08-25T10:00:00.000Z',
  };
}

function paymentConfig(key: string): PaymentGatewayConfig {
  return {
    stripeEnabled: true,
    stripePublishableKey: key,
    paypalEnabled: true,
    paypalClientId: '',
    paypalEmail: 'shop@flipbase.de',
    bankTransferEnabled: true,
    cashOnPickupEnabled: false,
  };
}

function carrierConfig(secret: string): CarrierConfig {
  return {
    useCompanyAddress: false,
    dhlEnabled: true,
    dhlEkp: '1234567890',
    dhlApiKey: secret,
    hermesEnabled: true,
    hermesClientId: 'hermes-account',
    hermesApiKey: `${secret}-hermes`,
    senderName: 'Ada Lovelace',
    senderCompany: 'Analytical Engines GmbH',
    senderStreet: 'Testweg',
    senderHouseNumber: '42a',
    senderPostalCode: '10115',
    senderCity: 'Berlin',
    senderCountry: 'Deutschland',
    senderEmail: 'ada@example.com',
    senderPhone: '+49 30 123456',
  };
}

function webhookConfig(secret: string): WebhookConfig {
  return {
    discordEnabled: true,
    discordWebhookUrl: `https://discord.example/${secret}`,
    telegramEnabled: true,
    telegramBotToken: secret,
    telegramChatId: 'chat-1',
    customWebhookEnabled: true,
    customWebhookUrl: `https://hooks.example/${secret}`,
    notifyOnSale: true,
    notifyOnPurchase: false,
    notifyOnLowMargin: true,
    soundEnabled: true,
  };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function renderedButton<T>(fixture: ComponentFixture<T>, label: string): HTMLButtonElement {
  const normalize = (text: string | null) => text?.replace(/\s+/g, ' ').trim() ?? '';
  const button = Array.from(
    (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button'),
  ).find((candidate) => normalize(candidate.textContent) === label);
  expect(button, `Gerenderter Button „${label}“ fehlt.`).toBeDefined();
  return button as HTMLButtonElement;
}

function renderedSubmitButton<T>(
  fixture: ComponentFixture<T>,
  formHeadingId: string,
): HTMLButtonElement {
  const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
    `form[aria-labelledby="${formHeadingId}"] button[type="submit"]`,
  );
  expect(button, `Gerenderter Submit für „${formHeadingId}“ fehlt.`).not.toBeNull();
  return button as HTMLButtonElement;
}

function enterSetting<T>(fixture: ComponentFixture<T>, control: string, value: string): void {
  const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
    `app-text-field[formcontrolname="${control}"] input`,
  )!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  fixture.detectChanges();
}

function renderedCheckbox<T>(fixture: ComponentFixture<T>, ariaLabel: string): HTMLButtonElement {
  const checkbox = Array.from(
    (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
      'button[role="checkbox"]',
    ),
  ).find((candidate) => candidate.getAttribute('aria-label') === ariaLabel);
  expect(checkbox, `Gerenderter Schalter „${ariaLabel}“ fehlt.`).toBeDefined();
  return checkbox as HTMLButtonElement;
}

async function selectRenderedOption<T>(
  fixture: ComponentFixture<T>,
  ariaLabel: string,
  optionLabel: string,
): Promise<void> {
  const normalize = (text: string | null) => text?.replace(/\s+/g, ' ').trim() ?? '';
  const trigger = Array.from(
    (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
      'button[role="combobox"]',
    ),
  ).find((candidate) => candidate.getAttribute('aria-label') === ariaLabel);
  expect(trigger, `Gerenderte Auswahl „${ariaLabel}“ fehlt.`).toBeDefined();

  (trigger as HTMLButtonElement).click();
  fixture.detectChanges();
  const option = Array.from(
    (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
      'button[role="option"]',
    ),
  ).find((candidate) => normalize(candidate.textContent) === optionLabel);
  expect(option, `Gerenderte Option „${optionLabel}“ fehlt.`).toBeDefined();

  (option as HTMLButtonElement).click();
  await flushAsyncAction(fixture);
}

function flushEffects<T>(fixture: ComponentFixture<T>): void {
  TestBed.flushEffects();
  fixture.detectChanges();
}

async function flushAsyncAction<T>(fixture: ComponentFixture<T>): Promise<void> {
  for (let turn = 0; turn < 6; turn += 1) await Promise.resolve();
  flushEffects(fixture);
}

function expectOnlyToast(
  toast: ToastService,
  type: ToastType,
  title: string,
  description?: string,
): void {
  expect(toast.toasts()).toHaveLength(1);
  expect(toast.toasts()[0]).toMatchObject({
    type,
    title,
    description,
    persistent: type === 'error',
  });
}

async function renderAccount(
  options: {
    readonly updateResult?: {
      readonly error: Error | null;
      readonly reportedBySyncStatus: boolean;
    };
    readonly confirmed?: boolean;
    readonly signOut?: () => Promise<void>;
  } = {},
) {
  const profile = signal<UserProfile | null>({
    id: 'user-1',
    email: 'ada@flipbase.de',
    full_name: 'Ada Lovelace',
    avatar_url: null,
  });
  const auth = {
    profile,
    currentUser: signal({ id: 'user-1', email: 'ada@flipbase.de' }),
    userName: () => profile()?.full_name || 'Ada Lovelace',
    aktualisiereProfil: vi.fn(async () =>
      Promise.resolve(
        options.updateResult ?? {
          error: null,
          reportedBySyncStatus: false,
        },
      ),
    ),
    abmeldenUeberall: vi.fn(options.signOut ?? (async () => Promise.resolve())),
  };
  const dialog = {
    frage: vi.fn(async () => Promise.resolve(options.confirmed ?? false)),
  };
  await TestBed.configureTestingModule({
    imports: [AccountSettingsComponent],
    providers: [
      ToastService,
      { provide: AuthService, useValue: auth },
      { provide: ProfileAvatarService, useValue: { avatarUrl: signal(null) } },
      { provide: ConfirmDialogService, useValue: dialog },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(AccountSettingsComponent);
  flushEffects(fixture);
  return { fixture, auth, dialog, toast: TestBed.inject(ToastService) };
}

async function renderDealCriteria(options: { readonly updateError?: Error | null } = {}) {
  const workspaceService = {
    currentWorkspace: signal<Workspace | null>(workspace('workspace-a', 'Konto A')),
    saveDealCriteria: vi.fn(async () => ({ error: options.updateError ?? null })),
  };
  await TestBed.configureTestingModule({
    imports: [DealCriteriaCardComponent],
    providers: [ToastService, { provide: WorkspaceService, useValue: workspaceService }],
  }).compileComponents();
  const fixture = TestBed.createComponent(DealCriteriaCardComponent);
  flushEffects(fixture);
  return { fixture, workspaceService, toast: TestBed.inject(ToastService) };
}

function member(id: string, role: WorkspaceRole = 'member'): WorkspaceMember {
  return {
    id,
    workspace_id: 'workspace-a',
    user_id: `user-${id}`,
    email: `${id}@flipbase.de`,
    role,
  };
}

function invite(id: number): WorkspaceInvite {
  return {
    id,
    email: `invite-${id}@flipbase.de`,
    role: 'accountant',
    created_at: '2026-08-25T10:00:00.000Z',
    expires_at: '2026-09-01T10:00:00.000Z',
  };
}

async function renderTeam(
  options: {
    readonly inviteError?: Error | null;
    readonly roleError?: Error | null;
    readonly removeError?: Error | null;
    readonly cancelError?: Error | null;
    readonly confirmed?: boolean;
    readonly canManage?: boolean;
  } = {},
) {
  const memberService = {
    members: signal<WorkspaceMember[]>([member('member-1')]),
    invites: signal<WorkspaceInvite[]>([invite(1)]),
    canManageTeam: signal(options.canManage ?? true),
    currentUserRole: signal(options.canManage === false ? 'member' : 'owner'),
    roles: signal([]),
    commissions: signal([]),
    saveCommission: vi.fn().mockResolvedValue(true),
    searchCandidate: vi.fn(async () => ({
      user_id: 'existing',
      display_name: 'Anna',
      handle: 'anna',
    })),
    teamLimit: signal<number | null>(3),
    teamUsed: signal(2),
    getRoleBadge: vi.fn((role: WorkspaceRole) => ({
      label: role === 'accountant' ? 'Steuerberater' : 'Mitarbeiter',
      description: role === 'accountant' ? 'Nur Lesen' : 'Einkauf, Inventar, Inserate und Verkauf',
    })),
    inviteMember: vi.fn(async () => ({ error: options.inviteError ?? null })),
    updateMemberRole: vi.fn(async () => ({ error: options.roleError ?? null })),
    removeMember: vi.fn(async () => ({ error: options.removeError ?? null })),
    cancelInvite: vi.fn(async () => ({ error: options.cancelError ?? null })),
  };
  const dialog = {
    frage: vi.fn(async () => Promise.resolve(options.confirmed ?? true)),
  };
  await TestBed.configureTestingModule({
    imports: [TeamSettingsComponent],
    providers: [
      ToastService,
      { provide: WorkspaceMemberService, useValue: memberService },
      { provide: ConfirmDialogService, useValue: dialog },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(TeamSettingsComponent);
  fixture.detectChanges();
  return { fixture, memberService, dialog, toast: TestBed.inject(ToastService) };
}

describe('Kontoeinstellungen – echte Angular-Fixture', () => {
  it('aktiviert Speichern nur so lange, wie der Profilname geändert ist', async () => {
    const { fixture } = await renderAccount();
    const button = renderedButton(fixture, 'Änderungen speichern');
    const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
      '#profile-name',
    )!;
    expect(button.disabled).toBe(true);
    for (const name of ['Grace Hopper', 'Ada Lovelace']) {
      input.value = name;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      expect(button.disabled).toBe(name === 'Ada Lovelace');
    }
  });

  it('bindet den gerenderten Primärbutton an das Profil-Payload und bestätigt den Erfolg', async () => {
    const { fixture, auth, toast } = await renderAccount();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Profil');
    enterSetting(fixture, 'fullName', 'Grace Hopper');

    renderedButton(fixture, 'Änderungen speichern').click();
    await flushAsyncAction(fixture);

    expect(auth.aktualisiereProfil).toHaveBeenCalledOnce();
    expect(auth.aktualisiereProfil).toHaveBeenCalledWith('Grace Hopper');
    expectOnlyToast(toast, 'success', 'Profil wurde gespeichert.');
  });

  it('deaktiviert die gerenderte Profilaktion bei einem ungültigen Namen', async () => {
    const { fixture, auth, toast } = await renderAccount();
    enterSetting(fixture, 'fullName', '');
    const saveButton = renderedButton(fixture, 'Änderungen speichern');

    expect(saveButton.disabled).toBe(true);
    saveButton.click();
    await flushAsyncAction(fixture);

    expect(auth.aktualisiereProfil).not.toHaveBeenCalled();
    expect(toast.toasts()).toEqual([]);
  });

  it('zeigt einen lokal behandelten Profilfehler persistent an und beendet den Ladezustand', async () => {
    const { fixture, toast } = await renderAccount({
      updateResult: { error: new Error('Nicht angemeldet'), reportedBySyncStatus: false },
    });

    enterSetting(fixture, 'fullName', 'Grace Hopper');
    renderedButton(fixture, 'Änderungen speichern').click();
    await flushAsyncAction(fixture);

    expect(fixture.componentInstance.isSavingProfile()).toBe(false);
    expectOnlyToast(toast, 'error', 'Profil konnte nicht gespeichert werden.', 'Nicht angemeldet');
  });

  it('dupliziert einen bereits zentral gemeldeten Profilfehler nicht', async () => {
    const { fixture, toast } = await renderAccount({
      updateResult: { error: new Error('Sync-Fehler'), reportedBySyncStatus: true },
    });

    enterSetting(fixture, 'fullName', 'Grace Hopper');
    renderedButton(fixture, 'Änderungen speichern').click();
    await flushAsyncAction(fixture);

    expect(fixture.componentInstance.isSavingProfile()).toBe(false);
    expect(toast.toasts()).toEqual([]);
  });

  it('bricht die globale Abmeldung nach der gerenderten Bestätigungsaktion ab', async () => {
    const { fixture, auth, dialog } = await renderAccount({ confirmed: false });

    renderedButton(fixture, 'Von allen Geräten abmelden').click();
    await flushAsyncAction(fixture);

    expect(dialog.frage).toHaveBeenCalledWith({
      titel: 'Von allen Geräten abmelden?',
      text: 'Alle offenen Sitzungen werden beendet – auch auf deinem Handy und auf fremden Rechnern. Du musst dich überall neu anmelden.',
      bestaetigenText: 'Überall abmelden',
      gefahr: true,
    });
    expect(auth.abmeldenUeberall).not.toHaveBeenCalled();
  });

  it('meldet nach Bestätigung überall ab und hält den Button nur währenddessen gesperrt', async () => {
    const pendingSignOut = deferred<void>();
    const { fixture, auth } = await renderAccount({
      confirmed: true,
      signOut: () => pendingSignOut.promise,
    });

    renderedButton(fixture, 'Von allen Geräten abmelden').click();
    await flushAsyncAction(fixture);

    expect(auth.abmeldenUeberall).toHaveBeenCalledOnce();
    expect(fixture.componentInstance.isSigningOutEverywhere()).toBe(true);
    expect(renderedButton(fixture, 'Von allen Geräten abmelden').disabled).toBe(true);

    pendingSignOut.resolve(undefined);
    await flushAsyncAction(fixture);
    expect(fixture.componentInstance.isSigningOutEverywhere()).toBe(false);
  });
});

describe('Deal-Kriterien – echte Angular-Fixture', () => {
  it('speichert nur die geänderten Mindestwerte des Kontos', async () => {
    const { fixture, workspaceService, toast } = await renderDealCriteria();
    fixture.componentInstance.form.patchValue({ minRoiPercent: 27, minProfitAmount: 18 });
    fixture.componentInstance.form.markAsDirty();
    fixture.detectChanges();

    renderedButton(fixture, 'Deal-Kriterien speichern').click();
    await flushAsyncAction(fixture);

    expect(workspaceService.saveDealCriteria).toHaveBeenCalledWith('workspace-a', {
      min_roi_percent: 27,
      min_profit_amount: 18,
    });
    expectOnlyToast(toast, 'success', 'Deal-Kriterien wurden gespeichert.');
  });

  it('blockiert negative Werte im gerenderten Button', async () => {
    const { fixture, workspaceService, toast } = await renderDealCriteria();
    fixture.componentInstance.form.controls.minRoiPercent.setValue(-1);
    fixture.componentInstance.form.markAsDirty();
    fixture.detectChanges();
    const saveButton = renderedButton(fixture, 'Deal-Kriterien speichern');

    expect(saveButton.disabled).toBe(true);
    saveButton.click();
    await flushAsyncAction(fixture);

    expect(workspaceService.saveDealCriteria).not.toHaveBeenCalled();
    expect(toast.toasts()).toEqual([]);
  });

  it('bestätigt ein fehlgeschlagenes Speichern nicht und beendet den Ladezustand', async () => {
    const { fixture, workspaceService, toast } = await renderDealCriteria({
      updateError: new Error('Sync-Fehler'),
    });
    fixture.componentInstance.form.controls.minProfitAmount.setValue(20);
    fixture.componentInstance.form.markAsDirty();
    fixture.detectChanges();

    renderedButton(fixture, 'Deal-Kriterien speichern').click();
    await flushAsyncAction(fixture);

    expect(workspaceService.saveDealCriteria).toHaveBeenCalledOnce();
    expect(fixture.componentInstance.isSaving()).toBe(false);
    expect(fixture.componentInstance.form.dirty).toBe(true);
    expect(toast.toasts()).toEqual([]);
  });
});

describe('Team-Einstellungen – echte Angular-Fixture', () => {
  it('zeigt belegte Plätze und blendet die Verwaltung für Mitarbeiter aus', async () => {
    const { fixture } = await renderTeam({ canManage: false });
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('2 von 3 Personen');
    expect(element.textContent).not.toContain('Mitglied einladen');
    expect(element.querySelector('[aria-label="member-1@flipbase.de entfernen"]')).toBeNull();
  });

  it('öffnet und schließt den Einladungsdialog über seine gerenderten Aktionen', async () => {
    const { fixture } = await renderTeam();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Steuerberater · Nur Lesen',
    );

    renderedButton(fixture, 'Mitglied einladen').click();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="dialog"]')).not.toBeNull();

    renderedButton(fixture, 'Abbrechen').click();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="dialog"]')).toBeNull();
  });

  it('sendet die interne Einladung erst nach der Auswahl eines Suchtreffers', async () => {
    const { fixture, memberService } = await renderTeam();
    renderedButton(fixture, 'Mitglied einladen').click();
    fixture.detectChanges();
    const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
      'input[aria-label="Nutzer"]',
    )!;
    const submit = renderedButton(fixture, 'Einladung senden');
    input.value = '@anna';
    input.dispatchEvent(new Event('input'));
    await vi.waitFor(() => expect(fixture.componentInstance.candidates()).toHaveLength(1));
    fixture.detectChanges();
    expect(submit.disabled).toBe(true);
    expect(memberService.searchCandidate).toHaveBeenCalledWith('@anna');
    const match = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      '[role="option"]',
    )!;
    expect(match.textContent).toContain('Anna (@anna)');
    match.click();
    fixture.detectChanges();
    expect(input.value).toBe('Anna (@anna)');
    submit.click();
    await flushAsyncAction(fixture);
    expect(memberService.inviteMember).toHaveBeenCalledWith(
      '@anna',
      'member',
      undefined,
      'existing',
    );
    expect(fixture.componentInstance.candidates()).toEqual([]);
  });

  it('verwirft verspätete Treffer beim Wechsel zu einer externen Einladung', async () => {
    const { fixture, memberService } = await renderTeam();
    const pending = deferred<Awaited<ReturnType<typeof memberService.searchCandidate>>>();
    memberService.searchCandidate.mockReturnValueOnce(pending.promise);
    const team = fixture.componentInstance;
    team.openInviteModal();
    team.search('anna@example.test');
    await vi.waitFor(() => expect(memberService.searchCandidate).toHaveBeenCalledOnce());
    team.setMode(false);
    pending.resolve({ user_id: 'old', display_name: 'Anna', handle: 'anna' });
    await flushAsyncAction(fixture);
    expect(team.candidates()).toEqual([]);
    expect(renderedButton(fixture, 'Einladung senden').disabled).toBe(true);
    expect(memberService.inviteMember).not.toHaveBeenCalled();
  });

  it('speichert einen gültigen neuen Satz in Hundertstelprozent und verhindert Überzahlungen', async () => {
    const { fixture, memberService } = await renderTeam();
    const team = fixture.componentInstance;
    team.editCommission({ ...team.commissionRows()[0], balance_cents: 400 });
    fixture.detectChanges();
    expect(renderedButton(fixture, 'Speichern').disabled).toBe(true);
    team.rate.set(10.25);
    team.payout.set(4.01);
    expect(team.canSaveCommission()).toBe(false);
    team.payout.set(4);
    fixture.detectChanges();
    renderedButton(fixture, 'Speichern').click();
    await flushAsyncAction(fixture);
    expect(memberService.saveCommission).toHaveBeenCalledWith('member-1', 1025, 400);
  });

  it('blockiert die ungültige Einladung am gerenderten Primärbutton', async () => {
    const { fixture, memberService, toast } = await renderTeam();
    renderedButton(fixture, 'Mitglied einladen').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Extern').click();
    fixture.componentInstance.inviteForm.controls.recipient.setValue('keine-mail');
    fixture.detectChanges();
    const submitButton = renderedButton(fixture, 'Einladung senden');

    expect(submitButton.disabled).toBe(true);
    submitButton.click();
    await flushAsyncAction(fixture);

    expect(memberService.inviteMember).not.toHaveBeenCalled();
    expect(toast.toasts()).toEqual([]);
  });

  it('sendet das Einladungs-Payload, bestätigt Erfolg und schließt den Dialog', async () => {
    const { fixture, memberService, toast } = await renderTeam();
    renderedButton(fixture, 'Mitglied einladen').click();
    fixture.componentInstance.setMode(false);
    fixture.componentInstance.inviteForm.setValue({
      recipient: 'team@flipbase.de',
      role: 'accountant',
    });
    fixture.detectChanges();

    renderedButton(fixture, 'Einladung senden').click();
    await flushAsyncAction(fixture);

    expect(memberService.inviteMember).toHaveBeenCalledWith(
      'team@flipbase.de',
      'accountant',
      undefined,
      undefined,
    );
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="dialog"]')).toBeNull();
    expectOnlyToast(toast, 'success', 'Einladung wurde versendet.');
  });

  it('hält den Dialog bei einem Einladungsfehler offen und rendert die Ursache', async () => {
    const { fixture, toast } = await renderTeam({
      inviteError: new Error('Einladung nicht möglich'),
    });
    renderedButton(fixture, 'Mitglied einladen').click();
    fixture.componentInstance.setMode(false);
    fixture.componentInstance.inviteForm.setValue({
      recipient: 'team@flipbase.de',
      role: 'member',
    });
    fixture.detectChanges();

    renderedButton(fixture, 'Einladung senden').click();
    await flushAsyncAction(fixture);

    expectOnlyToast(toast, 'error', 'Einladung nicht möglich');
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="dialog"]')).not.toBeNull();
    expect(fixture.componentInstance.isSendingInvite()).toBe(false);
  });

  it('bindet Rollenwechsel, bestätigtes Entfernen und Widerruf an die gerenderten Zeilen', async () => {
    const { fixture, memberService, dialog, toast } = await renderTeam({ confirmed: true });
    await selectRenderedOption(fixture, 'Rolle von member-1@flipbase.de', 'Administrator');

    const removeButton = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      '[aria-label="member-1@flipbase.de entfernen"]',
    );
    expect(removeButton).not.toBeNull();
    removeButton?.click();
    await flushAsyncAction(fixture);
    renderedButton(fixture, 'Widerrufen').click();
    await flushAsyncAction(fixture);

    expect(memberService.updateMemberRole).toHaveBeenCalledWith('member-1', 'admin');
    expect(dialog.frage).toHaveBeenCalledWith({
      titel: 'Mitglied entfernen?',
      text: 'Die Person verliert damit den Zugriff auf dieses Konto.',
      bestaetigenText: 'Entfernen',
      gefahr: true,
    });
    expect(memberService.removeMember).toHaveBeenCalledWith('member-1');
    expect(memberService.cancelInvite).toHaveBeenCalledWith(1);
    expect(toast.toasts().map(({ title }) => title)).toEqual([
      'Rolle wurde geändert.',
      'Mitglied wurde entfernt.',
      'Einladung wurde zurückgezogen.',
    ]);
  });

  it('entfernt ohne Bestätigung nicht und bestätigt fehlgeschlagene Teamaktionen nicht', async () => {
    const { fixture, memberService, toast } = await renderTeam({
      roleError: new Error('Rollenfehler'),
      removeError: new Error('Entfernfehler'),
      cancelError: new Error('Widerruffehler'),
      confirmed: false,
    });

    await selectRenderedOption(fixture, 'Rolle von member-1@flipbase.de', 'Administrator');
    await fixture.componentInstance.onRemoveMember('member-1');
    await fixture.componentInstance.onCancelInvite(1);

    expect(memberService.updateMemberRole).toHaveBeenCalledWith('member-1', 'admin');
    expect(memberService.removeMember).not.toHaveBeenCalled();
    expect(memberService.cancelInvite).toHaveBeenCalledWith(1);
    expect(toast.toasts().map(({ type, title }) => [type, title])).toEqual([
      ['error', 'Rollenfehler'],
    ]);
  });

  it('bestätigt einen fehlgeschlagenen, zuvor bestätigten Entfernvorgang nicht', async () => {
    const { fixture, memberService, toast } = await renderTeam({
      removeError: new Error('Sync-Fehler'),
      confirmed: true,
    });

    await fixture.componentInstance.onRemoveMember('member-1');

    expect(memberService.removeMember).toHaveBeenCalledWith('member-1');
    expect(toast.toasts()).toEqual([]);
  });
});

async function renderNotifications(
  options: {
    readonly updateResult?: MutationResult;
    readonly webhookTestResult?: { readonly success: boolean; readonly message: string };
    readonly permission?: 'granted' | 'denied' | 'default' | 'unsupported';
    readonly permissionResult?: boolean;
    readonly pushTestResult?: boolean;
    readonly previewResult?: NotificationSoundPreviewResult;
    readonly supportsSaleSound?: boolean;
    readonly centralThrow?: boolean;
  } = {},
) {
  const currentWorkspace = signal<Workspace | null>(workspace('workspace-a', 'Workspace A'));
  const config = signal<WebhookConfig>(webhookConfig('telegram-a-secret'));
  const loadedWorkspaceId = signal<string | null>('workspace-a');
  const supportsSaleSound = signal(options.supportsSaleSound ?? true);
  const updateConfig = vi.fn(
    async (_patch: Partial<WebhookConfig>): Promise<MutationResult> =>
      options.updateResult ?? { data: {}, error: null, reportedBySyncStatus: false },
  );
  const sendTestNotification = vi.fn(
    async (): Promise<{ success: boolean; message: string }> =>
      options.webhookTestResult ?? { success: true, message: 'Webhook erreicht.' },
  );
  const webhookService = {
    config,
    loadedWorkspaceId,
    supportsSaleSound,
    updateConfig,
    sendTestNotification,
  };
  const settings = signal<WebPushSettings>({
    enabled: true,
    notifyOnShopOrder: true,
    notifyOnFulfillment: false,
    notifyOnMarginAlert: true,
    soundEnabled: false,
  });
  const webPushService = {
    permission: signal(options.permission ?? 'default'),
    settings,
    requestPermission: vi.fn(async () => options.permissionResult ?? true),
    sendTestNotification: vi.fn(async () => options.pushTestResult ?? true),
    updateSettings: vi.fn(),
    deviceStatus: signal(options.permission === 'granted' ? 'active' : 'permission_required'),
    deviceMessage: signal(''),
    isActive: signal(options.permission === 'granted'),
    isBusy: signal(false),
    canActivate: signal(true),
    canDeactivate: signal(true),
    categories: signal<string[]>([]),
    allowedCategories: signal(['message', 'order', 'connection']),
    saveCategories: vi.fn(async () => true),
    refreshDevice: vi.fn(),
    deactivateDevice: vi.fn(async () => true),
  };
  const soundService = {
    preview: vi.fn(async (_kind: NotificationSoundKind) => options.previewResult ?? true),
    cancelPreview: vi.fn(),
  };
  const syncStatus = {
    istZentralGemeldet: vi.fn(() => options.centralThrow ?? false),
  };
  await TestBed.configureTestingModule({
    imports: [NotificationSettingsComponent],
    providers: [
      ToastService,
      { provide: WorkspaceService, useValue: { currentWorkspace } },
      { provide: WebhookService, useValue: webhookService },
      { provide: WebPushService, useValue: webPushService },
      { provide: SyncStatusService, useValue: syncStatus },
      { provide: NotificationSoundService, useValue: soundService },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(NotificationSettingsComponent);
  flushEffects(fixture);
  return {
    fixture,
    currentWorkspace,
    config,
    loadedWorkspaceId,
    supportsSaleSound,
    webhookService,
    webPushService,
    soundService,
    syncStatus,
    toast: TestBed.inject(ToastService),
  };
}

describe('Benachrichtigungseinstellungen – echte Angular-Fixture', () => {
  it('erkennt die Rückkehr zum ausgeschalteten Zustand bei fehlender Discord-Einstellung', async () => {
    const { fixture, config } = await renderNotifications();
    const partial: Partial<WebhookConfig> = { ...config() };
    delete partial.discordEnabled;
    config.set(partial as WebhookConfig);
    flushEffects(fixture);
    const button = renderedButton(fixture, 'Webhook-Einstellungen speichern');
    expect(button.disabled).toBe(true);
    for (const disabled of [false, true]) {
      renderedCheckbox(fixture, 'Discord Webhook aktivieren').click();
      fixture.detectChanges();
      expect(button.disabled).toBe(disabled);
    }
  });

  it('zeigt bei altem Handler nur den gemeinsamen Tonschalter', async () => {
    const { fixture } = await renderNotifications({ supportsSaleSound: false });
    const root = fixture.nativeElement as HTMLElement;

    expect(renderedCheckbox(fixture, 'Benachrichtigungstöne').getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(root.querySelector('button[role="checkbox"][aria-label="Verkaufston"]')).toBeNull();
    expect(root.querySelector('button[aria-label="Verkaufston probehören"]')).toBeNull();
  });

  it.each(['Webhook-Einstellungen speichern', 'Discord-Test senden'])(
    'lässt mit altem Handler beim Button %s das neue Feld vollständig weg',
    async (label) => {
      const { fixture, webhookService, toast } = await renderNotifications({
        supportsSaleSound: false,
      });
      fixture.componentInstance.webhookForm.patchValue({
        soundEnabled: false,
        saleSoundEnabled: true,
      });
      enterSetting(fixture, 'discordWebhookUrl', 'https://discord.example/new');

      renderedButton(fixture, label).click();
      await flushAsyncAction(fixture);

      expect(webhookService.updateConfig).toHaveBeenCalledOnce();
      const payload = webhookService.updateConfig.mock.calls[0][0];
      expect(payload.soundEnabled).toBe(false);
      expect(payload).not.toHaveProperty('saleSoundEnabled');
      if (label === 'Discord-Test senden') {
        expect(webhookService.sendTestNotification).toHaveBeenCalledExactlyOnceWith('discord');
        expectOnlyToast(toast, 'success', 'Test-Webhook wurde versendet.');
      } else {
        expectOnlyToast(toast, 'success', 'Webhook-Konfiguration wurde gespeichert.');
      }
    },
  );

  it.each([
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ])(
    'liest und speichert beide Töne unabhängig (allgemein: %s, Verkauf: %s)',
    async (general, sale) => {
      const { fixture, config, webhookService } = await renderNotifications();
      config.set({
        ...webhookConfig('workspace-a'),
        soundEnabled: general,
        saleSoundEnabled: sale,
      });
      flushEffects(fixture);

      const generalControl = renderedCheckbox(fixture, 'Allgemeiner Benachrichtigungston');
      const saleControl = renderedCheckbox(fixture, 'Verkaufston');
      expect(generalControl.getAttribute('aria-checked')).toBe(String(general));
      expect(saleControl.getAttribute('aria-checked')).toBe(String(sale));

      generalControl.click();
      fixture.detectChanges();
      expect(saleControl.getAttribute('aria-checked')).toBe(String(sale));
      saleControl.click();
      fixture.detectChanges();
      expect(generalControl.getAttribute('aria-checked')).toBe(String(!general));
      renderedButton(fixture, 'Webhook-Einstellungen speichern').click();
      await flushAsyncAction(fixture);

      expect(webhookService.updateConfig).toHaveBeenCalledOnce();
      expect(webhookService.updateConfig).toHaveBeenCalledWith(
        expect.objectContaining({ soundEnabled: !general, saleSoundEnabled: !sale }),
      );
      const saved = webhookService.updateConfig.mock.calls[0][0];
      config.set({ ...webhookConfig('workspace-a'), ...saved });
      flushEffects(fixture);
      expect(generalControl.getAttribute('aria-checked')).toBe(String(!general));
      expect(saleControl.getAttribute('aria-checked')).toBe(String(!sale));
    },
  );

  it('zeigt den Verkaufston erst nach bestätigter Unterstützung im aktuellen Workspace', async () => {
    const { fixture, currentWorkspace, config, loadedWorkspaceId, supportsSaleSound } =
      await renderNotifications();
    config.set({ ...webhookConfig('workspace-a'), soundEnabled: true, saleSoundEnabled: false });
    flushEffects(fixture);
    expect(renderedCheckbox(fixture, 'Verkaufston').getAttribute('aria-checked')).toBe('false');

    currentWorkspace.set(workspace('workspace-b', 'Workspace B'));
    loadedWorkspaceId.set(null);
    supportsSaleSound.set(false);
    flushEffects(fixture);
    expect(
      (fixture.nativeElement as HTMLElement).querySelector(
        'button[role="checkbox"][aria-label="Verkaufston"]',
      ),
    ).toBeNull();

    config.set({ ...webhookConfig('workspace-b'), soundEnabled: false });
    loadedWorkspaceId.set('workspace-b');
    flushEffects(fixture);
    expect(renderedCheckbox(fixture, 'Benachrichtigungstöne').getAttribute('aria-checked')).toBe(
      'false',
    );
    expect(
      (fixture.nativeElement as HTMLElement).querySelector(
        'button[role="checkbox"][aria-label="Verkaufston"]',
      ),
    ).toBeNull();

    config.set({ ...webhookConfig('workspace-b'), soundEnabled: true, saleSoundEnabled: false });
    supportsSaleSound.set(true);
    flushEffects(fixture);
    expect(renderedCheckbox(fixture, 'Verkaufston').getAttribute('aria-checked')).toBe('false');
  });

  it.each([
    ['general', 'Allgemeinen Benachrichtigungston probehören'],
    ['sale', 'Verkaufston probehören'],
  ] as const)(
    'spielt %s auch ausgeschaltet probe, ohne Einstellungen oder Benachrichtigungen zu ändern',
    async (kind, label) => {
      const { fixture, config, soundService, webhookService, webPushService } =
        await renderNotifications();
      config.set({ ...webhookConfig('workspace-a'), soundEnabled: false, saleSoundEnabled: false });
      flushEffects(fixture);
      const form = fixture.componentInstance.webhookForm;
      const before = form.getRawValue();
      const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
        `button[aria-label="${label}"]`,
      );
      expect(button).not.toBeNull();
      expect(button!.type).toBe('button');
      expect(button!.disabled).toBe(false);
      button!.click();
      await flushAsyncAction(fixture);

      expect(soundService.preview).toHaveBeenCalledExactlyOnceWith(kind);
      expect(form.getRawValue()).toEqual(before);
      expect(form.pristine).toBe(true);
      expect(webhookService.updateConfig).not.toHaveBeenCalled();
      expect(webhookService.sendTestNotification).not.toHaveBeenCalled();
      expect(webPushService.updateSettings).not.toHaveBeenCalled();
      expect(webPushService.sendTestNotification).not.toHaveBeenCalled();
    },
  );

  it('zeigt bei fehlgeschlagenem Probehören einen Fehler ohne Speicherversuch', async () => {
    const { fixture, soundService, webhookService, toast } = await renderNotifications({
      previewResult: false,
    });
    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      'button[aria-label="Verkaufston probehören"]',
    );
    expect(button).not.toBeNull();
    button!.click();
    await flushAsyncAction(fixture);

    expect(soundService.preview).toHaveBeenCalledExactlyOnceWith('sale');
    expect(webhookService.updateConfig).not.toHaveBeenCalled();
    expectOnlyToast(toast, 'error', 'Der Ton konnte nicht abgespielt werden.');
  });

  it('zeigt für eine ersetzte Vorschau keinen Fehler', async () => {
    const { fixture, webhookService, toast } = await renderNotifications({
      previewResult: 'cancelled',
    });

    await fixture.componentInstance.onPreviewSound('sale');

    expect(toast.toasts()).toEqual([]);
    expect(webhookService.updateConfig).not.toHaveBeenCalled();
  });

  it.each(['workspace', 'destroy'] as const)(
    'bricht beim Verlassen durch %s die Vorschau ab und zeigt keinen verspäteten Fehler',
    async (leave) => {
      const { fixture, currentWorkspace, soundService, toast } = await renderNotifications();
      const pending = deferred<NotificationSoundPreviewResult>();
      soundService.preview.mockReturnValueOnce(pending.promise);
      soundService.cancelPreview.mockClear();
      const preview = fixture.componentInstance.onPreviewSound('sale');

      if (leave === 'workspace') {
        currentWorkspace.set(workspace('workspace-b', 'Workspace B'));
        flushEffects(fixture);
      } else {
        fixture.destroy();
      }
      expect(soundService.cancelPreview).toHaveBeenCalledOnce();
      pending.resolve(false);
      await preview;

      expect(toast.toasts()).toEqual([]);
    },
  );

  it('leert A-Geheimnisse beim Wechsel, ignoriert verspätetes A und patcht erst geladenes B', async () => {
    const { fixture, currentWorkspace, config, loadedWorkspaceId } = await renderNotifications();
    expect(fixture.componentInstance.webhookForm.controls.telegramBotToken.value).toBe('');
    expect(fixture.componentInstance.isLoadingWorkspaceConfig()).toBe(false);

    currentWorkspace.set(workspace('workspace-b', 'Workspace B'));
    loadedWorkspaceId.set(null);
    flushEffects(fixture);

    expect(fixture.componentInstance.webhookForm.controls.discordWebhookUrl.value).toBe('');
    expect(fixture.componentInstance.webhookForm.controls.telegramBotToken.value).toBe('');
    expect(fixture.componentInstance.webhookForm.controls.customWebhookUrl.value).toBe('');
    expect(fixture.componentInstance.isLoadingWorkspaceConfig()).toBe(true);
    expect(renderedButton(fixture, 'Webhook-Einstellungen speichern').disabled).toBe(true);

    config.set(webhookConfig('late-a-secret'));
    loadedWorkspaceId.set('workspace-a');
    flushEffects(fixture);
    expect(fixture.componentInstance.webhookForm.controls.telegramBotToken.value).toBe('');

    config.set(webhookConfig('telegram-b-secret'));
    loadedWorkspaceId.set('workspace-b');
    flushEffects(fixture);

    expect(fixture.componentInstance.webhookForm.controls.telegramBotToken.value).toBe('');
    expect(fixture.componentInstance.webhookForm.controls.discordWebhookUrl.value).toBe('');
    expect(fixture.componentInstance.isLoadingWorkspaceConfig()).toBe(false);
  });

  it('bindet den gerenderten Primärbutton an das vollständige getrimmte Webhook-Payload', async () => {
    const { fixture, webhookService, toast } = await renderNotifications();
    fixture.componentInstance.webhookForm.setValue({
      discordEnabled: true,
      discordWebhookUrl: '',
      telegramEnabled: false,
      telegramBotToken: ' telegram-secret ',
      telegramChatId: ' chat-42 ',
      customWebhookEnabled: true,
      customWebhookUrl: ' https://hooks.example/new ',
      notifyOnSale: false,
      notifyOnPurchase: true,
      soundEnabled: false,
      saleSoundEnabled: true,
    });
    enterSetting(fixture, 'discordWebhookUrl', ' https://discord.example/new ');

    renderedButton(fixture, 'Webhook-Einstellungen speichern').click();
    await flushAsyncAction(fixture);

    expect(webhookService.updateConfig).toHaveBeenCalledOnce();
    expect(webhookService.updateConfig).toHaveBeenCalledWith({
      discordEnabled: true,
      discordWebhookUrl: 'https://discord.example/new',
      telegramEnabled: false,
      telegramBotToken: 'telegram-secret',
      telegramChatId: 'chat-42',
      customWebhookEnabled: true,
      customWebhookUrl: 'https://hooks.example/new',
      notifyOnSale: false,
      notifyOnPurchase: true,
      soundEnabled: false,
      saleSoundEnabled: true,
    });
    expectOnlyToast(toast, 'success', 'Webhook-Konfiguration wurde gespeichert.');
  });

  it('meldet eine unbestätigte Webhook-Antwort mit der eindeutigen Fallback-Ursache', async () => {
    const { fixture, toast } = await renderNotifications({
      updateResult: { data: null, error: null, reportedBySyncStatus: false },
    });

    renderedCheckbox(fixture, 'Discord Webhook aktivieren').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Webhook-Einstellungen speichern').click();
    await flushAsyncAction(fixture);

    expectOnlyToast(
      toast,
      'error',
      'Webhook-Konfiguration konnte nicht gespeichert werden.',
      'Keine bestätigte Webhook-Konfiguration.',
    );
    expect(fixture.componentInstance.isSavingWebhookConfig()).toBe(false);
  });

  it('zeigt einen lokalen Webhook-Fehler persistent an', async () => {
    const { fixture, toast } = await renderNotifications({
      updateResult: {
        data: null,
        error: new Error('Webhook offline'),
        reportedBySyncStatus: false,
      },
    });

    renderedCheckbox(fixture, 'Discord Webhook aktivieren').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Webhook-Einstellungen speichern').click();
    await flushAsyncAction(fixture);

    expectOnlyToast(
      toast,
      'error',
      'Webhook-Konfiguration konnte nicht gespeichert werden.',
      'Webhook offline',
    );
  });

  it('dupliziert einen vom SyncStatus gemeldeten Webhook-Fehler nicht', async () => {
    const { fixture, toast } = await renderNotifications({
      updateResult: {
        data: null,
        error: new Error('Sync-Fehler'),
        reportedBySyncStatus: true,
      },
    });

    renderedCheckbox(fixture, 'Discord Webhook aktivieren').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Webhook-Einstellungen speichern').click();
    await flushAsyncAction(fixture);

    expect(toast.toasts()).toEqual([]);
    expect(fixture.componentInstance.isSavingWebhookConfig()).toBe(false);
  });

  it('lässt einen verspäteten A-Erfolg den laufenden B-Save nicht beenden', async () => {
    const updateA = deferred<MutationResult>();
    const updateB = deferred<MutationResult>();
    const { fixture, currentWorkspace, config, loadedWorkspaceId, webhookService, toast } =
      await renderNotifications();
    webhookService.updateConfig
      .mockReturnValueOnce(updateA.promise)
      .mockReturnValueOnce(updateB.promise);

    renderedCheckbox(fixture, 'Discord Webhook aktivieren').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Webhook-Einstellungen speichern').click();
    await Promise.resolve();
    expect(fixture.componentInstance.isSavingWebhookConfig()).toBe(true);

    currentWorkspace.set(workspace('workspace-b', 'Workspace B'));
    loadedWorkspaceId.set(null);
    flushEffects(fixture);
    config.set(webhookConfig('telegram-b-secret'));
    loadedWorkspaceId.set('workspace-b');
    flushEffects(fixture);

    renderedCheckbox(fixture, 'Discord Webhook aktivieren').click();
    fixture.detectChanges();
    const saveBButton = renderedSubmitButton(fixture, 'webhook-heading');
    expect(saveBButton.disabled).toBe(false);
    saveBButton.click();
    await Promise.resolve();
    expect(webhookService.updateConfig).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.isSavingWebhookConfig()).toBe(true);

    updateA.resolve({ data: {}, error: null, reportedBySyncStatus: false });
    await flushAsyncAction(fixture);

    expect(toast.toasts()).toEqual([]);
    expect(fixture.componentInstance.isSavingWebhookConfig()).toBe(true);

    updateB.resolve({ data: {}, error: null, reportedBySyncStatus: false });
    await flushAsyncAction(fixture);

    expectOnlyToast(toast, 'success', 'Webhook-Konfiguration wurde gespeichert.');
    expect(fixture.componentInstance.isSavingWebhookConfig()).toBe(false);
  });

  it('ignoriert eine verspätete A-Rejection und meldet nur die laufende B-Rejection', async () => {
    const updateA = deferred<MutationResult>();
    const updateB = deferred<MutationResult>();
    const staleError = new Error('Workspace A ist offline');
    const currentError = new Error('Workspace B ist offline');
    const {
      fixture,
      currentWorkspace,
      config,
      loadedWorkspaceId,
      webhookService,
      syncStatus,
      toast,
    } = await renderNotifications();
    webhookService.updateConfig
      .mockReturnValueOnce(updateA.promise)
      .mockReturnValueOnce(updateB.promise);

    renderedCheckbox(fixture, 'Discord Webhook aktivieren').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Webhook-Einstellungen speichern').click();
    await Promise.resolve();
    currentWorkspace.set(workspace('workspace-b', 'Workspace B'));
    loadedWorkspaceId.set(null);
    flushEffects(fixture);
    config.set(webhookConfig('telegram-b-secret'));
    loadedWorkspaceId.set('workspace-b');
    flushEffects(fixture);

    renderedCheckbox(fixture, 'Discord Webhook aktivieren').click();
    fixture.detectChanges();
    const saveBButton = renderedSubmitButton(fixture, 'webhook-heading');
    expect(saveBButton.disabled).toBe(false);
    saveBButton.click();
    await Promise.resolve();
    expect(webhookService.updateConfig).toHaveBeenCalledTimes(2);

    updateA.reject(staleError);
    await flushAsyncAction(fixture);

    expect(syncStatus.istZentralGemeldet).not.toHaveBeenCalled();
    expect(toast.toasts()).toEqual([]);
    expect(fixture.componentInstance.isSavingWebhookConfig()).toBe(true);

    updateB.reject(currentError);
    await flushAsyncAction(fixture);

    expect(syncStatus.istZentralGemeldet).toHaveBeenCalledOnce();
    expect(syncStatus.istZentralGemeldet).toHaveBeenCalledWith(currentError);
    expectOnlyToast(
      toast,
      'error',
      'Webhook-Konfiguration konnte nicht gespeichert werden.',
      currentError.message,
    );
    expect(fixture.componentInstance.isSavingWebhookConfig()).toBe(false);
  });

  it('sendet nach einem Workspace-Wechsel keinen verspäteten Webhook-Test', async () => {
    const pendingUpdate = deferred<MutationResult>();
    const { fixture, currentWorkspace, webhookService, toast } = await renderNotifications();
    webhookService.updateConfig.mockReturnValueOnce(pendingUpdate.promise);
    fixture.componentInstance.webhookForm.controls.discordEnabled.setValue(true);
    fixture.detectChanges();

    renderedButton(fixture, 'Discord-Test senden').click();
    await Promise.resolve();
    expect(fixture.componentInstance.isTestingWebhook()).toBe(true);

    currentWorkspace.set(workspace('workspace-b', 'Workspace B'));
    flushEffects(fixture);
    pendingUpdate.resolve({ data: {}, error: null, reportedBySyncStatus: false });
    await flushAsyncAction(fixture);

    expect(webhookService.sendTestNotification).not.toHaveBeenCalled();
    expect(toast.toasts()).toEqual([]);
    expect(fixture.componentInstance.isTestingWebhook()).toBe(false);
  });

  it('speichert vor dem gerenderten Webhook-Test und bestätigt dessen Erfolg', async () => {
    const { fixture, webhookService, toast } = await renderNotifications();
    fixture.componentInstance.webhookForm.controls.discordEnabled.setValue(true);
    fixture.detectChanges();

    renderedButton(fixture, 'Discord-Test senden').click();
    await flushAsyncAction(fixture);

    expect(webhookService.updateConfig).toHaveBeenCalledOnce();
    expect(webhookService.sendTestNotification).toHaveBeenCalledOnce();
    expect(webhookService.sendTestNotification).toHaveBeenCalledWith('discord');
    expectOnlyToast(toast, 'success', 'Test-Webhook wurde versendet.');
  });

  it('zeigt die vom Webhook-Test gemeldete Fehlerursache an', async () => {
    const { fixture, toast } = await renderNotifications({
      webhookTestResult: { success: false, message: 'Webhook ist nicht erreichbar.' },
    });
    fixture.componentInstance.webhookForm.controls.discordEnabled.setValue(true);
    fixture.detectChanges();

    renderedButton(fixture, 'Discord-Test senden').click();
    await flushAsyncAction(fixture);

    expectOnlyToast(
      toast,
      'error',
      'Test-Webhook konnte nicht versendet werden.',
      'Webhook ist nicht erreichbar.',
    );
  });

  it('fängt einen geworfenen Webhook-Testfehler ab und setzt den Ladezustand zurück', async () => {
    const { fixture, webhookService, syncStatus, toast } = await renderNotifications();
    webhookService.sendTestNotification.mockRejectedValueOnce(new Error('Test explodiert'));
    fixture.componentInstance.webhookForm.controls.discordEnabled.setValue(true);
    fixture.detectChanges();

    renderedButton(fixture, 'Discord-Test senden').click();
    await flushAsyncAction(fixture);

    expect(syncStatus.istZentralGemeldet).toHaveBeenCalledWith(expect.any(Error));
    expect(fixture.componentInstance.isTestingWebhook()).toBe(false);
    expectOnlyToast(
      toast,
      'error',
      'Test-Webhook konnte nicht versendet werden.',
      'Test explodiert',
    );
  });

  it.each([
    [true, 'success', 'Dieses Gerät wurde für Push aktiviert.', undefined],
    [
      false,
      'error',
      'Dieses Gerät konnte nicht aktiviert werden.',
      'Prüfe die Browserfreigabe und versuche es erneut.',
    ],
  ] as const)(
    'meldet das Ergebnis der gerenderten Push-Berechtigungsaktion (%s)',
    async (permissionResult, type, title, description) => {
      const { fixture, webPushService, toast } = await renderNotifications({ permissionResult });

      renderedButton(fixture, 'Push aktivieren').click();
      await flushAsyncAction(fixture);

      expect(webPushService.requestPermission).toHaveBeenCalledOnce();
      expectOnlyToast(toast, type, title, description);
    },
  );

  it.each([
    [true, 'success', 'Test zur Zustellung übergeben.', undefined],
    [
      false,
      'error',
      'Test konnte nicht zur Zustellung übergeben werden.',
      'Bitte versuche es erneut.',
    ],
  ] as const)(
    'meldet das Ergebnis der gerenderten Test-Push-Aktion (%s)',
    async (pushTestResult, type, title, description) => {
      const { fixture, webPushService, toast } = await renderNotifications({
        permission: 'granted',
        pushTestResult,
      });

      renderedButton(fixture, 'Test senden').click();
      await flushAsyncAction(fixture);

      expect(webPushService.sendTestNotification).toHaveBeenCalledOnce();
      expect(fixture.componentInstance.isTestingPush()).toBe(false);
      expectOnlyToast(toast, type, title, description);
    },
  );

  it.each([
    ['Neue Bestellungen', 'order'],
    ['Nachrichten und Statusmeldungen', 'message'],
  ])('speichert %s nur als ausdrücklich ausgewählte Serverkategorie', async (label, category) => {
    const { fixture, webPushService, toast } = await renderNotifications({ permission: 'granted' });
    renderedCheckbox(fixture, label).click();
    await flushAsyncAction(fixture);
    expect(webPushService.saveCategories).toHaveBeenCalledWith([category]);
    expect(webPushService.updateSettings).not.toHaveBeenCalled();
    expectOnlyToast(toast, 'success', 'Push-Kategorien wurden gespeichert.');
  });
});
async function renderStore(
  options: {
    readonly updateResult?: MutationResult;
    readonly centralThrow?: boolean;
  } = {},
) {
  const currentWorkspace = signal<Workspace | null>(workspace('workspace-a', 'Workspace A'));
  const storeSettings = signal({ payments: paymentConfig('pk_workspace_a') });
  const loadedWorkspaceId = signal<string | null>('workspace-a');
  const updatePaymentsConfig = vi.fn(
    async (): Promise<MutationResult> =>
      options.updateResult ?? { data: {}, error: null, reportedBySyncStatus: false },
  );
  const storeService = {
    storeSettings,
    loadedWorkspaceId,
    updatePaymentsConfig,
    companyBankAccount: signal<CompanyBankAccount | null>({
      accountHolder: 'Zentraler Inhaber',
      iban: 'DE89370400440532013000',
      bic: '',
      bankName: 'Zentralbank',
    }),
  };
  const syncStatus = {
    istZentralGemeldet: vi.fn(() => options.centralThrow ?? false),
  };
  const company = {
    isLoading: signal(false),
    loadError: signal<Error | null>(null),
    load: vi.fn(),
  };
  await TestBed.configureTestingModule({
    imports: [StoreSettingsComponent],
    providers: [
      provideRouter([]),
      ToastService,
      {
        provide: WorkspaceShopService,
        useValue: {
          active: signal(true),
          entitled: signal(true),
          saving: signal(false),
          error: signal(null),
          setEnabled: vi.fn(async () => true),
        },
      },
      { provide: WorkspaceService, useValue: { currentWorkspace } },
      { provide: StoreService, useValue: storeService },
      { provide: CompanyProfileService, useValue: company },
      { provide: SyncStatusService, useValue: syncStatus },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(StoreSettingsComponent);
  flushEffects(fixture);
  return {
    fixture,
    currentWorkspace,
    storeSettings,
    loadedWorkspaceId,
    storeService,
    company,
    syncStatus,
    toast: TestBed.inject(ToastService),
  };
}

describe('Shop-Einstellungen – echte Angular-Fixture', () => {
  it('unterscheidet Unternehmens-Laden und Ladefehler von fehlenden Bankdaten und bietet erneutes Laden an', async () => {
    const { fixture, company, storeService } = await renderStore();
    storeService.companyBankAccount.set(null);
    company.isLoading.set(true);
    flushEffects(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Unternehmensbankdaten werden geladen…');
    expect(root.textContent).not.toContain('Für Banküberweisung fehlen');
    company.isLoading.set(false);
    company.loadError.set(new Error('Verbindungsfehler'));
    flushEffects(fixture);
    expect(root.textContent).toContain('Unternehmensbankdaten konnten nicht geladen werden.');
    renderedButton(fixture, 'Unternehmensdaten erneut laden').click();
    expect(company.load).toHaveBeenCalledWith('workspace-a');
  });
  it('zeigt das zentrale Konto maskiert und führt zur einzigen Bankdatenpflege', async () => {
    const { fixture } = await renderStore();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('DE89 •••• 3000');
    expect(root.textContent).toContain('Zentraler Inhaber');
    expect(root.querySelector('a[href="/settings/company"]')).not.toBeNull();
    expect(root.querySelector('[formcontrolname="bankIban"]')).toBeNull();
  });
  it('leert A-Zahlungsdaten beim Wechsel, ignoriert verspätetes A und patcht erst geladenes B', async () => {
    const { fixture, currentWorkspace, storeSettings, loadedWorkspaceId } = await renderStore();
    expect(fixture.componentInstance.paymentForm.controls.stripePublishableKey.value).toBe(
      'pk_workspace_a',
    );
    expect(fixture.componentInstance.isLoadingWorkspaceConfig()).toBe(false);

    currentWorkspace.set(workspace('workspace-b', 'Workspace B'));
    loadedWorkspaceId.set(null);
    flushEffects(fixture);

    expect(fixture.componentInstance.paymentForm.controls.stripePublishableKey.value).toBe('');
    expect(fixture.componentInstance.isLoadingWorkspaceConfig()).toBe(true);
    expect(renderedButton(fixture, 'Zahlungsmethoden speichern').disabled).toBe(true);

    storeSettings.set({ payments: paymentConfig('pk_late_workspace_a') });
    loadedWorkspaceId.set('workspace-a');
    flushEffects(fixture);
    expect(fixture.componentInstance.paymentForm.controls.stripePublishableKey.value).toBe('');

    storeSettings.set({ payments: paymentConfig('pk_workspace_b') });
    loadedWorkspaceId.set('workspace-b');
    flushEffects(fixture);

    expect(fixture.componentInstance.paymentForm.controls.stripePublishableKey.value).toBe(
      'pk_workspace_b',
    );
    expect(fixture.componentInstance.isLoadingWorkspaceConfig()).toBe(false);
  });

  it('bindet den gerenderten Primärbutton an das vollständige getrimmte Zahlungs-Payload', async () => {
    const { fixture, storeService, toast } = await renderStore();
    fixture.componentInstance.paymentForm.setValue({
      stripeEnabled: true,
      stripePublishableKey: '',
      paypalEnabled: true,
      paypalEmail: ' payments@flipbase.de ',
      bankTransferEnabled: true,
      cashOnPickupEnabled: false,
    });
    enterSetting(fixture, 'stripePublishableKey', ' pk_live_new ');

    renderedButton(fixture, 'Zahlungsmethoden speichern').click();
    await flushAsyncAction(fixture);

    expect(storeService.updatePaymentsConfig).toHaveBeenCalledOnce();
    expect(storeService.updatePaymentsConfig).toHaveBeenCalledWith({
      stripeEnabled: true,
      stripePublishableKey: 'pk_live_new',
      paypalEnabled: true,
      paypalEmail: 'payments@flipbase.de',
      bankTransferEnabled: true,
      cashOnPickupEnabled: false,
    });
    expectOnlyToast(toast, 'success', 'Zahlungsmethoden wurden gespeichert.');
  });

  it('blockiert das Speichern ohne passend geladene Workspace-Konfiguration', async () => {
    const { fixture, loadedWorkspaceId, storeService, toast } = await renderStore();
    loadedWorkspaceId.set(null);
    flushEffects(fixture);
    const saveButton = renderedButton(fixture, 'Zahlungsmethoden speichern');

    expect(saveButton.disabled).toBe(true);
    saveButton.click();
    await flushAsyncAction(fixture);

    expect(storeService.updatePaymentsConfig).not.toHaveBeenCalled();
    expect(toast.toasts()).toEqual([]);
  });

  it('meldet eine unbestätigte Zahlungsantwort mit der eindeutigen Fallback-Ursache', async () => {
    const { fixture, toast } = await renderStore({
      updateResult: { data: null, error: null, reportedBySyncStatus: false },
    });

    renderedCheckbox(fixture, 'Stripe aktivieren').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Zahlungsmethoden speichern').click();
    await flushAsyncAction(fixture);

    expectOnlyToast(
      toast,
      'error',
      'Zahlungsmethoden konnten nicht gespeichert werden.',
      'Keine bestätigten Zahlungsmethoden.',
    );
    expect(fixture.componentInstance.isSavingPaymentConfig()).toBe(false);
  });

  it('zeigt einen lokalen Zahlungsfehler persistent an', async () => {
    const { fixture, toast } = await renderStore({
      updateResult: {
        data: null,
        error: new Error('Payment offline'),
        reportedBySyncStatus: false,
      },
    });

    renderedCheckbox(fixture, 'Stripe aktivieren').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Zahlungsmethoden speichern').click();
    await flushAsyncAction(fixture);

    expectOnlyToast(
      toast,
      'error',
      'Zahlungsmethoden konnten nicht gespeichert werden.',
      'Payment offline',
    );
  });

  it('dupliziert einen vom SyncStatus gemeldeten Zahlungsfehler nicht', async () => {
    const { fixture, toast } = await renderStore({
      updateResult: { data: null, error: new Error('Sync-Fehler'), reportedBySyncStatus: true },
    });

    renderedCheckbox(fixture, 'Stripe aktivieren').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Zahlungsmethoden speichern').click();
    await flushAsyncAction(fixture);

    expect(toast.toasts()).toEqual([]);
    expect(fixture.componentInstance.isSavingPaymentConfig()).toBe(false);
  });

  it('fängt einen geworfenen Zahlungsfehler ab und setzt den Ladezustand zurück', async () => {
    const { fixture, storeService, syncStatus, toast } = await renderStore();
    storeService.updatePaymentsConfig.mockRejectedValueOnce(new Error('Datenbank offline'));

    renderedCheckbox(fixture, 'Stripe aktivieren').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Zahlungsmethoden speichern').click();
    await flushAsyncAction(fixture);

    expect(syncStatus.istZentralGemeldet).toHaveBeenCalledWith(expect.any(Error));
    expect(fixture.componentInstance.isSavingPaymentConfig()).toBe(false);
    expectOnlyToast(
      toast,
      'error',
      'Zahlungsmethoden konnten nicht gespeichert werden.',
      'Datenbank offline',
    );
  });

  it('lässt einen verspäteten A-Erfolg den laufenden B-Save nicht beenden', async () => {
    const updateA = deferred<MutationResult>();
    const updateB = deferred<MutationResult>();
    const { fixture, currentWorkspace, storeSettings, loadedWorkspaceId, storeService, toast } =
      await renderStore();
    storeService.updatePaymentsConfig
      .mockReturnValueOnce(updateA.promise)
      .mockReturnValueOnce(updateB.promise);

    renderedCheckbox(fixture, 'Stripe aktivieren').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Zahlungsmethoden speichern').click();
    await Promise.resolve();
    expect(fixture.componentInstance.isSavingPaymentConfig()).toBe(true);

    currentWorkspace.set(workspace('workspace-b', 'Workspace B'));
    loadedWorkspaceId.set(null);
    flushEffects(fixture);
    storeSettings.set({ payments: paymentConfig('pk_workspace_b') });
    loadedWorkspaceId.set('workspace-b');
    flushEffects(fixture);

    renderedCheckbox(fixture, 'Stripe aktivieren').click();
    fixture.detectChanges();
    const saveBButton = renderedSubmitButton(fixture, 'store-heading');
    expect(saveBButton.disabled).toBe(false);
    saveBButton.click();
    await Promise.resolve();
    expect(storeService.updatePaymentsConfig).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.isSavingPaymentConfig()).toBe(true);

    updateA.resolve({ data: {}, error: null, reportedBySyncStatus: false });
    await flushAsyncAction(fixture);

    expect(toast.toasts()).toEqual([]);
    expect(fixture.componentInstance.isSavingPaymentConfig()).toBe(true);

    updateB.resolve({ data: {}, error: null, reportedBySyncStatus: false });
    await flushAsyncAction(fixture);

    expectOnlyToast(toast, 'success', 'Zahlungsmethoden wurden gespeichert.');
    expect(fixture.componentInstance.isSavingPaymentConfig()).toBe(false);
  });

  it('ignoriert eine verspätete A-Rejection und meldet nur die laufende B-Rejection', async () => {
    const updateA = deferred<MutationResult>();
    const updateB = deferred<MutationResult>();
    const staleError = new Error('Workspace A ist offline');
    const currentError = new Error('Workspace B ist offline');
    const {
      fixture,
      currentWorkspace,
      storeSettings,
      loadedWorkspaceId,
      storeService,
      syncStatus,
      toast,
    } = await renderStore();
    storeService.updatePaymentsConfig
      .mockReturnValueOnce(updateA.promise)
      .mockReturnValueOnce(updateB.promise);

    renderedCheckbox(fixture, 'Stripe aktivieren').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Zahlungsmethoden speichern').click();
    await Promise.resolve();
    currentWorkspace.set(workspace('workspace-b', 'Workspace B'));
    loadedWorkspaceId.set(null);
    flushEffects(fixture);
    storeSettings.set({ payments: paymentConfig('pk_workspace_b') });
    loadedWorkspaceId.set('workspace-b');
    flushEffects(fixture);

    renderedCheckbox(fixture, 'Stripe aktivieren').click();
    fixture.detectChanges();
    const saveBButton = renderedSubmitButton(fixture, 'store-heading');
    expect(saveBButton.disabled).toBe(false);
    saveBButton.click();
    await Promise.resolve();
    expect(storeService.updatePaymentsConfig).toHaveBeenCalledTimes(2);

    updateA.reject(staleError);
    await flushAsyncAction(fixture);

    expect(syncStatus.istZentralGemeldet).not.toHaveBeenCalled();
    expect(toast.toasts()).toEqual([]);
    expect(fixture.componentInstance.isSavingPaymentConfig()).toBe(true);

    updateB.reject(currentError);
    await flushAsyncAction(fixture);

    expect(syncStatus.istZentralGemeldet).toHaveBeenCalledOnce();
    expect(syncStatus.istZentralGemeldet).toHaveBeenCalledWith(currentError);
    expectOnlyToast(
      toast,
      'error',
      'Zahlungsmethoden konnten nicht gespeichert werden.',
      currentError.message,
    );
    expect(fixture.componentInstance.isSavingPaymentConfig()).toBe(false);
  });
});

async function renderShipping(
  options: {
    readonly updateResult?: MutationResult;
    readonly centralThrow?: boolean;
  } = {},
) {
  const currentWorkspace = signal<Workspace | null>(workspace('workspace-a', 'Workspace A'));
  const config = signal<CarrierConfig>(carrierConfig('dhl-a-secret'));
  const loadedWorkspaceId = signal<string | null>('workspace-a');
  const loadError = signal<Error | null>(null);
  const loadFromSupabase = vi.fn(async () => undefined);
  const updateCarrierConfig = vi.fn(
    async (): Promise<MutationResult> =>
      options.updateResult ?? { data: {}, error: null, reportedBySyncStatus: false },
  );
  const fulfillmentService = {
    carrierConfig: config,
    loadedWorkspaceId,
    loadError,
    loadFromSupabase,
    updateCarrierConfig,
  };
  const syncStatus = {
    istZentralGemeldet: vi.fn(() => options.centralThrow ?? false),
  };
  await TestBed.configureTestingModule({
    imports: [ShippingSettingsComponent],
    providers: [
      ToastService,
      { provide: WorkspaceService, useValue: { currentWorkspace } },
      { provide: FulfillmentService, useValue: fulfillmentService },
      { provide: SyncStatusService, useValue: syncStatus },
      provideRouter([]),
      {
        provide: CompanyProfileService,
        useValue: {
          profile: signal(companyProfileFixture('workspace-a')),
          isLoading: signal(false),
          loadError: signal(null),
          load: vi.fn(),
        },
      },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(ShippingSettingsComponent);
  flushEffects(fixture);
  return {
    fixture,
    currentWorkspace,
    config,
    loadedWorkspaceId,
    loadError,
    fulfillmentService,
    syncStatus,
    toast: TestBed.inject(ToastService),
  };
}

describe('Versandeinstellungen – echte Angular-Fixture', () => {
  it('zeigt Unternehmensanschrift schreibgeschützt und bewahrt den Override beim Zurückschalten', async () => {
    const { fixture, config } = await renderShipping();
    config.update((value) => ({ ...value, useCompanyAddress: true }));
    flushEffects(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[formcontrolname="senderStreet"]')).toBeNull();
    expect(root.textContent).toContain('Testweg 1');
    fixture.componentInstance.carrierForm.controls.useCompanyAddress.setValue(false);
    flushEffects(fixture);
    expect(root.querySelector('[formcontrolname="senderStreet"]')).not.toBeNull();
    expect(fixture.componentInstance.carrierForm.controls.senderStreet.value).toBe('Testweg');
  });
  it('weist leere Pflichtfelder und eine ungültige E-Mail verständlich aus', async () => {
    const { fixture, fulfillmentService } = await renderShipping();
    fixture.componentInstance.carrierForm.patchValue({
      senderName: '   ',
      senderEmail: 'keine-mail',
    });
    fixture.componentInstance.carrierForm.controls.senderName.markAsTouched();
    fixture.componentInstance.carrierForm.controls.senderEmail.markAsTouched();
    fixture.detectChanges();

    expect(renderedButton(fixture, 'Versandeinstellungen speichern').disabled).toBe(true);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Name ist erforderlich.');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Bitte gib eine gültige E-Mail-Adresse ein.',
    );
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('input[aria-invalid="true"]'),
    ).not.toBeNull();
    expect(fulfillmentService.updateCarrierConfig).not.toHaveBeenCalled();
  });

  it('zeigt Ladefehler an und bietet einen erneuten Versuch an', async () => {
    const { fixture, loadError, fulfillmentService } = await renderShipping();
    loadError.set(new Error('Datenbank offline'));
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'Versanddaten konnten nicht geladen werden.',
    );
    renderedButton(fixture, 'Erneut laden').click();

    expect(fulfillmentService.loadFromSupabase).toHaveBeenCalledWith('workspace-a');
    expect(renderedButton(fixture, 'Versandeinstellungen speichern').disabled).toBe(true);
  });

  it('leert A-Geheimnisse beim Wechsel, ignoriert verspätetes A und patcht erst geladenes B', async () => {
    const { fixture, currentWorkspace, config, loadedWorkspaceId } = await renderShipping();
    expect(fixture.componentInstance.carrierForm.controls.dhlApiKey.value).toBe('dhl-a-secret');
    expect(fixture.componentInstance.isLoadingWorkspaceConfig()).toBe(false);

    currentWorkspace.set(workspace('workspace-b', 'Workspace B'));
    loadedWorkspaceId.set(null);
    flushEffects(fixture);

    expect(fixture.componentInstance.carrierForm.controls.dhlApiKey.value).toBe('');
    expect(fixture.componentInstance.carrierForm.controls.hermesApiKey.value).toBe('');
    expect(fixture.componentInstance.isLoadingWorkspaceConfig()).toBe(true);
    expect(renderedButton(fixture, 'Versandeinstellungen speichern').disabled).toBe(true);

    config.set(carrierConfig('dhl-late-a-secret'));
    loadedWorkspaceId.set('workspace-a');
    flushEffects(fixture);
    expect(fixture.componentInstance.carrierForm.controls.dhlApiKey.value).toBe('');

    config.set(carrierConfig('dhl-b-secret'));
    loadedWorkspaceId.set('workspace-b');
    flushEffects(fixture);

    expect(fixture.componentInstance.carrierForm.controls.dhlApiKey.value).toBe('dhl-b-secret');
    expect(fixture.componentInstance.carrierForm.controls.hermesApiKey.value).toBe(
      'dhl-b-secret-hermes',
    );
    expect(fixture.componentInstance.isLoadingWorkspaceConfig()).toBe(false);
  });

  it('bindet den gerenderten Primärbutton an das vollständige getrimmte Carrier-Payload', async () => {
    const { fixture, fulfillmentService, toast } = await renderShipping();
    fixture.componentInstance.carrierForm.setValue({
      useCompanyAddress: false,
      dhlEnabled: true,
      dhlEkp: '',
      dhlApiKey: ' dhl-secret ',
      hermesEnabled: true,
      hermesClientId: ' hermes-id ',
      hermesApiKey: ' hermes-secret ',
      senderName: ' Ada Lovelace ',
      senderCompany: ' Analytical Engines GmbH ',
      senderStreet: ' Testweg ',
      senderHouseNumber: ' 42a ',
      senderPostalCode: ' 10115 ',
      senderCity: ' Berlin ',
      senderCountry: ' Deutschland ',
      senderEmail: 'ada@example.com',
      senderPhone: ' +49 30 123456 ',
    });
    enterSetting(fixture, 'dhlEkp', ' 9876543210 ');

    renderedButton(fixture, 'Versandeinstellungen speichern').click();
    await flushAsyncAction(fixture);

    expect(fulfillmentService.updateCarrierConfig).toHaveBeenCalledOnce();
    expect(fulfillmentService.updateCarrierConfig).toHaveBeenCalledWith({
      useCompanyAddress: false,
      dhlEnabled: true,
      dhlEkp: '9876543210',
      dhlApiKey: 'dhl-secret',
      hermesEnabled: true,
      hermesClientId: 'hermes-id',
      hermesApiKey: 'hermes-secret',
      senderName: 'Ada Lovelace',
      senderCompany: 'Analytical Engines GmbH',
      senderStreet: 'Testweg',
      senderHouseNumber: '42a',
      senderPostalCode: '10115',
      senderCity: 'Berlin',
      senderCountry: 'Deutschland',
      senderEmail: 'ada@example.com',
      senderPhone: '+49 30 123456',
    });
    expectOnlyToast(toast, 'success', 'Versanddienstleister wurden gespeichert.');
  });

  it('blockiert das Speichern ohne passend geladene Workspace-Konfiguration', async () => {
    const { fixture, loadedWorkspaceId, fulfillmentService, toast } = await renderShipping();
    loadedWorkspaceId.set(null);
    flushEffects(fixture);
    const saveButton = renderedButton(fixture, 'Versandeinstellungen speichern');

    expect(saveButton.disabled).toBe(true);
    saveButton.click();
    await flushAsyncAction(fixture);

    expect(fulfillmentService.updateCarrierConfig).not.toHaveBeenCalled();
    expect(toast.toasts()).toEqual([]);
  });

  it('meldet eine unbestätigte Carrier-Antwort mit der eindeutigen Fallback-Ursache', async () => {
    const { fixture, toast } = await renderShipping({
      updateResult: { data: null, error: null, reportedBySyncStatus: false },
    });

    renderedCheckbox(fixture, 'DHL aktivieren').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Versandeinstellungen speichern').click();
    await flushAsyncAction(fixture);

    expectOnlyToast(
      toast,
      'error',
      'Versanddienstleister konnten nicht gespeichert werden.',
      'Keine bestätigte Carrier-Konfiguration.',
    );
    expect(fixture.componentInstance.isSavingCarrierConfig()).toBe(false);
  });

  it('zeigt einen lokalen Carrier-Fehler persistent an', async () => {
    const { fixture, toast } = await renderShipping({
      updateResult: {
        data: null,
        error: new Error('Carrier offline'),
        reportedBySyncStatus: false,
      },
    });

    renderedCheckbox(fixture, 'DHL aktivieren').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Versandeinstellungen speichern').click();
    await flushAsyncAction(fixture);

    expectOnlyToast(
      toast,
      'error',
      'Versanddienstleister konnten nicht gespeichert werden.',
      'Carrier offline',
    );
  });

  it('dupliziert einen vom SyncStatus gemeldeten Carrier-Fehler nicht', async () => {
    const { fixture, toast } = await renderShipping({
      updateResult: { data: null, error: new Error('Sync-Fehler'), reportedBySyncStatus: true },
    });

    renderedCheckbox(fixture, 'DHL aktivieren').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Versandeinstellungen speichern').click();
    await flushAsyncAction(fixture);

    expect(toast.toasts()).toEqual([]);
    expect(fixture.componentInstance.isSavingCarrierConfig()).toBe(false);
  });

  it('fängt einen geworfenen Carrier-Fehler ab und setzt den Ladezustand zurück', async () => {
    const { fixture, fulfillmentService, syncStatus, toast } = await renderShipping();
    fulfillmentService.updateCarrierConfig.mockRejectedValueOnce(new Error('Datenbank offline'));

    renderedCheckbox(fixture, 'DHL aktivieren').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Versandeinstellungen speichern').click();
    await flushAsyncAction(fixture);

    expect(syncStatus.istZentralGemeldet).toHaveBeenCalledWith(expect.any(Error));
    expect(fixture.componentInstance.isSavingCarrierConfig()).toBe(false);
    expectOnlyToast(
      toast,
      'error',
      'Versanddienstleister konnten nicht gespeichert werden.',
      'Datenbank offline',
    );
  });

  it('lässt einen verspäteten A-Erfolg den laufenden B-Save nicht beenden', async () => {
    const updateA = deferred<MutationResult>();
    const updateB = deferred<MutationResult>();
    const { fixture, currentWorkspace, config, loadedWorkspaceId, fulfillmentService, toast } =
      await renderShipping();
    fulfillmentService.updateCarrierConfig
      .mockReturnValueOnce(updateA.promise)
      .mockReturnValueOnce(updateB.promise);

    renderedCheckbox(fixture, 'DHL aktivieren').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Versandeinstellungen speichern').click();
    await Promise.resolve();
    expect(fixture.componentInstance.isSavingCarrierConfig()).toBe(true);

    currentWorkspace.set(workspace('workspace-b', 'Workspace B'));
    loadedWorkspaceId.set(null);
    flushEffects(fixture);
    config.set(carrierConfig('dhl-b-secret'));
    loadedWorkspaceId.set('workspace-b');
    flushEffects(fixture);

    renderedCheckbox(fixture, 'DHL aktivieren').click();
    fixture.detectChanges();
    const saveBButton = renderedSubmitButton(fixture, 'shipping-heading');
    expect(saveBButton.disabled).toBe(false);
    saveBButton.click();
    await Promise.resolve();
    expect(fulfillmentService.updateCarrierConfig).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.isSavingCarrierConfig()).toBe(true);

    updateA.resolve({ data: {}, error: null, reportedBySyncStatus: false });
    await flushAsyncAction(fixture);

    expect(toast.toasts()).toEqual([]);
    expect(fixture.componentInstance.isSavingCarrierConfig()).toBe(true);

    updateB.resolve({ data: {}, error: null, reportedBySyncStatus: false });
    await flushAsyncAction(fixture);

    expectOnlyToast(toast, 'success', 'Versanddienstleister wurden gespeichert.');
    expect(fixture.componentInstance.isSavingCarrierConfig()).toBe(false);
  });

  it('ignoriert eine verspätete A-Rejection und meldet nur die laufende B-Rejection', async () => {
    const updateA = deferred<MutationResult>();
    const updateB = deferred<MutationResult>();
    const staleError = new Error('Workspace A ist offline');
    const currentError = new Error('Workspace B ist offline');
    const {
      fixture,
      currentWorkspace,
      config,
      loadedWorkspaceId,
      fulfillmentService,
      syncStatus,
      toast,
    } = await renderShipping();
    fulfillmentService.updateCarrierConfig
      .mockReturnValueOnce(updateA.promise)
      .mockReturnValueOnce(updateB.promise);

    renderedCheckbox(fixture, 'DHL aktivieren').click();
    fixture.detectChanges();
    renderedButton(fixture, 'Versandeinstellungen speichern').click();
    await Promise.resolve();
    currentWorkspace.set(workspace('workspace-b', 'Workspace B'));
    loadedWorkspaceId.set(null);
    flushEffects(fixture);
    config.set(carrierConfig('dhl-b-secret'));
    loadedWorkspaceId.set('workspace-b');
    flushEffects(fixture);

    renderedCheckbox(fixture, 'DHL aktivieren').click();
    fixture.detectChanges();
    const saveBButton = renderedSubmitButton(fixture, 'shipping-heading');
    expect(saveBButton.disabled).toBe(false);
    saveBButton.click();
    await Promise.resolve();
    expect(fulfillmentService.updateCarrierConfig).toHaveBeenCalledTimes(2);

    updateA.reject(staleError);
    await flushAsyncAction(fixture);

    expect(syncStatus.istZentralGemeldet).not.toHaveBeenCalled();
    expect(toast.toasts()).toEqual([]);
    expect(fixture.componentInstance.isSavingCarrierConfig()).toBe(true);

    updateB.reject(currentError);
    await flushAsyncAction(fixture);

    expect(syncStatus.istZentralGemeldet).toHaveBeenCalledOnce();
    expect(syncStatus.istZentralGemeldet).toHaveBeenCalledWith(currentError);
    expectOnlyToast(
      toast,
      'error',
      'Versanddienstleister konnten nicht gespeichert werden.',
      currentError.message,
    );
    expect(fixture.componentInstance.isSavingCarrierConfig()).toBe(false);
  });
});
