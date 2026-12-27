import { hasSettingsChanges } from '../../models/settings-form-changes';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { CardComponent } from '../../../../shared/components/card/card.component';
import { BadgeComponent } from '../../../../shared/components/badge/badge.component';
import { maskCompanyIban } from '../../../../core/models/company-store.models';
import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { LucideCreditCard, LucideDynamicIcon, LucideLandmark, LucideSave } from '@lucide/angular';
import { StoreService } from '../../../../core/services/store.service';
import { WorkspaceShopService } from '../../../../core/services/workspace-shop.service';
import { CompanyProfileService } from '../../../../core/services/company-profile.service';
import { SyncStatusService } from '../../../../core/services/sync-status.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { CustomCheckboxComponent } from '../../../../shared/components/custom-checkbox/custom-checkbox.component';
import { TextFieldComponent } from '../../../../shared/components/text-field/text-field.component';

@Component({
  selector: 'app-store-settings',
  imports: [
    ButtonComponent,
    CardComponent,
    BadgeComponent,
    ReactiveFormsModule,
    LucideDynamicIcon,
    CustomCheckboxComponent,
    TextFieldComponent,
  ],
  templateUrl: './store-settings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class StoreSettingsComponent {
  readonly shop = inject(WorkspaceShopService);

  async onShopChanged(enabled: boolean): Promise<void> {
    if (await this.shop.setEnabled(enabled))
      this.toast.success(enabled ? 'Shop-System wurde aktiviert.' : 'Shop-System wurde pausiert.');
  }
  readonly storeService = inject(StoreService);
  readonly company = inject(CompanyProfileService);
  private readonly workspaceService = inject(WorkspaceService);
  private readonly toast = inject(ToastService);
  private readonly syncStatus = inject(SyncStatusService);
  readonly maskIban = maskCompanyIban;
  readonly cardIcon = LucideCreditCard;
  readonly bankIcon = LucideLandmark;
  readonly saveIcon = LucideSave;
  readonly paymentForm = new FormGroup({
    stripeEnabled: new FormControl(true),
    stripePublishableKey: new FormControl(''),
    paypalEnabled: new FormControl(true),
    paypalEmail: new FormControl(''),
    bankTransferEnabled: new FormControl(true),
    cashOnPickupEnabled: new FormControl(true),
  });
  readonly isLoadingWorkspaceConfig = signal(true);
  readonly isSavingPaymentConfig = signal(false);
  private saveRequestId = 0;
  private saveWorkspaceId: string | null = null;
  constructor() {
    effect(() => {
      const workspaceId = this.workspaceService.currentWorkspace()?.id ?? null;
      if (workspaceId !== this.saveWorkspaceId) {
        this.saveWorkspaceId = workspaceId;
        this.saveRequestId += 1;
        this.isSavingPaymentConfig.set(false);
      }
      if (!workspaceId || this.storeService.loadedWorkspaceId() !== workspaceId) {
        this.isLoadingWorkspaceConfig.set(workspaceId !== null);
        this.paymentForm.reset(
          {
            stripeEnabled: false,
            stripePublishableKey: '',
            paypalEnabled: false,
            paypalEmail: '',
            bankTransferEnabled: false,
            cashOnPickupEnabled: false,
          },
          { emitEvent: false, overwriteDefaultValue: true },
        );
        return;
      }
      this.paymentForm.reset(this.storeService.storeSettings().payments, {
        emitEvent: false,
        overwriteDefaultValue: true,
      });
      this.isLoadingWorkspaceConfig.set(false);
    });
  }
  get canSavePayments(): boolean {
    return (
      !this.isLoadingWorkspaceConfig() &&
      !this.isSavingPaymentConfig() &&
      this.paymentForm.valid &&
      hasSettingsChanges(this.paymentForm.controls)
    );
  }
  async onSavePaymentConfig(): Promise<void> {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (!workspaceId || !this.canSavePayments) return;
    const value = this.paymentForm.getRawValue();
    const requestId = ++this.saveRequestId;
    this.isSavingPaymentConfig.set(true);
    try {
      const result = await this.storeService.updatePaymentsConfig({
        stripeEnabled: !!value.stripeEnabled,
        stripePublishableKey: value.stripePublishableKey?.trim() || '',
        paypalEnabled: !!value.paypalEnabled,
        paypalEmail: value.paypalEmail?.trim() || '',
        bankTransferEnabled: !!value.bankTransferEnabled,
        cashOnPickupEnabled: !!value.cashOnPickupEnabled,
      });
      if (!this.isCurrentSave(requestId, workspaceId)) return;
      if (result.error || !result.data) {
        const error = result.error ?? new Error('Keine bestätigten Zahlungsmethoden.');
        if (!result.reportedBySyncStatus)
          this.toast.error('Zahlungsmethoden konnten nicht gespeichert werden.', error.message);
        return;
      }
      this.toast.success('Zahlungsmethoden wurden gespeichert.');
    } catch (reason: unknown) {
      if (!this.isCurrentSave(requestId, workspaceId)) return;
      const error = reason instanceof Error ? reason : new Error('Unbekannter Fehler');
      if (!this.syncStatus.isCentrallyReported(error))
        this.toast.error('Zahlungsmethoden konnten nicht gespeichert werden.', error.message);
    } finally {
      if (this.isCurrentSave(requestId, workspaceId)) this.isSavingPaymentConfig.set(false);
    }
  }
  retryCompanyLoad(): void {
    const workspaceId = this.workspaceService.currentWorkspace()?.id;
    if (workspaceId) void this.company.load(workspaceId);
  }
  private isCurrentSave(requestId: number, workspaceId: string): boolean {
    return (
      requestId === this.saveRequestId &&
      this.workspaceService.currentWorkspace()?.id === workspaceId
    );
  }
}
