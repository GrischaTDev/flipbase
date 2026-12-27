import { PreparedReadService } from '../../../../../../core/services/prepared-read.service';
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
import { CardComponent } from '../../../../../../shared/components/card/card.component';
import { ButtonComponent } from '../../../../../../shared/components/button/button.component';
import { CustomCheckboxComponent } from '../../../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { ToastService } from '../../../../../../shared/components/toast/toast.service';
import { VintedShippingService } from '../../../../../fulfillment/vinted-shipping.service';
import { defaultOptions, type ShippingOptions } from '../../../../../fulfillment/shipment';
import { vintedPreparedReadKeys } from '../../../services/vinted-prepared-read-keys';

@Component({
  selector: 'app-vinted-shipping-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CardComponent, ButtonComponent, CustomCheckboxComponent],
  templateUrl: './vinted-shipping-settings.component.html',
})
export class VintedShippingSettingsComponent {
  readonly workspaceId = input.required<string>();
  private readonly shipping = inject(VintedShippingService);
  private readonly toast = inject(ToastService);
  private readonly preparedReads = inject(PreparedReadService);
  readonly settings = resource({
    params: () => this.workspaceId(),
    stream: ({ params }) => {
      const key = vintedPreparedReadKeys.shippingSettings(params);
      // Ohne Umweg über ein Promise stehen die Schalter schon beim ersten Zeichnen richtig.
      const prepared = this.preparedReads.take<ShippingOptions>(key);
      if (prepared) return signal({ value: prepared.value });
      return this.preparedReads
        .read(key, () => this.shipping.settings(params))
        .then((value) => signal({ value }));
    },
  });
  readonly draft = linkedSignal(() =>
    this.settings.hasValue() ? this.settings.value() : defaultOptions,
  );
  readonly saving = signal(false);
  readonly switches: { key: keyof ShippingOptions; label: string; hint: string }[] = [
    {
      key: 'auto_request',
      label: 'Versandscheine automatisch erstellen',
      hint: 'Flipbase fordert das Label für die vom Käufer gewählte Versandart an und speichert es. Das gilt auch für offene Verkäufe.',
    },
    {
      key: 'auto_fetch',
      label: 'Vorhandene Versandscheine automatisch herunterladen',
      hint: 'Flipbase speichert auch Labels, die bereits bei Vinted erstellt wurden.',
    },
    {
      key: 'prefer_print',
      label: 'Druckfertiges Label bevorzugen',
      hint: 'Wenn du die Option ausschaltest, bevorzugt Flipbase den QR-Code. Bietet Vinted nur ein Format an, verwendet Flipbase dieses automatisch.',
    },
  ];
  readonly dirty = computed(() => {
    if (!this.settings.hasValue()) return false;
    const saved = this.settings.value();
    return this.switches.some((s) => this.draft()[s.key] !== saved[s.key]);
  });
  reset() {
    if (this.settings.hasValue()) this.draft.set(this.settings.value());
  }
  change(key: keyof ShippingOptions, value: boolean) {
    this.draft.update((d) => ({ ...d, [key]: value }));
  }
  async save() {
    if (!this.dirty() || this.saving()) return;
    const workspaceId = this.workspaceId();
    const options = this.draft();
    this.saving.set(true);
    try {
      await this.shipping.save(workspaceId, options);
      if (this.workspaceId() === workspaceId) {
        this.settings.set(options);
        this.toast.success('Versandeinstellungen gespeichert');
      }
    } catch {
      this.toast.error('Versandeinstellungen konnten nicht gespeichert werden.');
    } finally {
      this.saving.set(false);
    }
  }
}
