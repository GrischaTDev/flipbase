import {
  Component,
  ChangeDetectionStrategy,
  computed,
  inject,
  linkedSignal,
  input,
  resource,
  signal,
} from '@angular/core';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { CustomSelectComponent } from '../../../../shared/components/custom-select/custom-select.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { VintedShippingService } from '../../../fulfillment/vinted-shipping.service';
import { defaultOptions, type ShippingOptions } from '../../../fulfillment/shipment';

@Component({
  selector: 'app-vinted-shipping-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CardComponent, ButtonComponent, CustomCheckboxComponent, CustomSelectComponent],
  templateUrl: './vinted-shipping-settings.component.html',
})
export class VintedShippingSettingsComponent {
  readonly workspaceId = input.required<string>();
  private readonly shipping = inject(VintedShippingService);
  private readonly toast = inject(ToastService);
  readonly accounts = resource({
    params: () => this.workspaceId(),
    loader: async ({ params }) =>
      (await this.shipping.accounts(params)).filter(
        (a) => a.external_account_id && a.execution_mode === 'cloud',
      ),
  });
  readonly options = computed(() =>
    this.accounts.hasValue()
      ? this.accounts.value().map((a) => ({ value: a.id, label: a.display_name }))
      : [],
  );
  readonly selected = linkedSignal(() => this.options()[0]?.value ?? '');
  readonly current = computed(() =>
    this.accounts.hasValue() ? this.accounts.value().find((a) => a.id === this.selected()) : null,
  );
  readonly draft = linkedSignal(() => ({ ...(this.current()?.options ?? defaultOptions) }));
  readonly saving = signal(false);
  readonly switches: { key: keyof ShippingOptions; label: string }[] = [
    { key: 'auto_fetch', label: 'Vorhandene Versandscheine automatisch abrufen' },
    { key: 'auto_request', label: 'Neue Versandscheine automatisch anfordern' },
    { key: 'prefer_print', label: 'Druckfertiges PDF bevorzugen' },
    { key: 'allow_qr', label: 'Digitalen QR-Code zulassen' },
    { key: 'sync_status', label: 'Versandstatus automatisch übernehmen' },
    { key: 'notify_issues', label: 'Bei Problemen in Flipbase benachrichtigen' },
  ];
  readonly dirty = computed(
    () =>
      !!this.current() &&
      this.switches.some((s) => this.draft()[s.key] !== this.current()?.options[s.key]),
  );
  change(key: keyof ShippingOptions, value: boolean) {
    this.draft.update((d) => ({ ...d, [key]: value }));
  }
  async save() {
    const account = this.current(),
      options = this.draft();
    if (!account || !this.dirty() || this.saving()) return;
    this.saving.set(true);
    try {
      await this.shipping.save(account, options);
      if (this.current() === account) {
        this.accounts.update((rows) => rows?.map((a) => (a === account ? { ...a, options } : a)));
        this.selected.set(account.id);
        this.toast.success('Versandeinstellungen gespeichert');
      }
    } catch {
      this.toast.error('Versandeinstellungen konnten nicht gespeichert werden.');
    } finally {
      this.saving.set(false);
    }
  }
}
