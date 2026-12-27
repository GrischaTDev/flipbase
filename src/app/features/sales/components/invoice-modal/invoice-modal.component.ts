import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { LucideFileText, LucidePrinter, LucideSend } from '@lucide/angular';
import { Invoice } from '../../../../core/models/invoice.models';
import { InvoiceService } from '../../../../core/services/invoice.service';
import { SyncStatusService } from '../../../../core/services/sync-status.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { ItemConditionLabelPipe } from '../../../../shared/pipes/item-condition-label.pipe';
import { ToastService } from '../../../../shared/components/toast/toast.service';

@Component({
  selector: 'app-invoice-modal',
  imports: [ButtonComponent, ModalShellComponent, CurrencyPipe, DatePipe, ItemConditionLabelPipe],
  templateUrl: './invoice-modal.component.html',
  styleUrl: './invoice-modal.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InvoiceModalComponent {
  private readonly invoiceService = inject(InvoiceService);
  private readonly toast = inject(ToastService);
  private readonly syncStatus = inject(SyncStatusService);

  readonly invoice = input.required<Invoice>();
  readonly closed = output<void>();

  readonly printerIcon = LucidePrinter;
  readonly fileIcon = LucideFileText;
  readonly sendIcon = LucideSend;

  readonly isSendingEmail = signal<boolean>(false);
  readonly documentLogoUrl = signal<string | null>(null);
  readonly logoUnavailable = signal(false);
  private logoVersion = 0;

  constructor() {
    effect(() => {
      void this.loadDocumentLogo();
    });
  }

  async loadDocumentLogo(): Promise<void> {
    const version = ++this.logoVersion;
    this.documentLogoUrl.set(null);
    this.logoUnavailable.set(false);
    const path = this.invoice().seller.logoPath;
    if (!path) return;
    try {
      const url = await this.invoiceService.getDocumentLogoUrl(path);
      if (version === this.logoVersion) this.documentLogoUrl.set(url);
    } catch {
      if (version === this.logoVersion) this.logoUnavailable.set(true);
    }
  }

  onLogoError(): void {
    this.documentLogoUrl.set(null);
    this.logoUnavailable.set(true);
  }

  documentLabel(): string {
    return this.invoice().documentType === 'correction'
      ? 'Korrekturbeleg'
      : this.invoice().total < 0
        ? 'Gutschrift'
        : 'Rechnung';
  }

  printInvoice(): void {
    window.print();
  }

  async sendEmail(): Promise<void> {
    this.isSendingEmail.set(true);
    try {
      const res = await this.invoiceService.prepareConfirmationEmail(this.invoice());
      if (!res.success || res.error) {
        const failure = res.error ?? new Error('Die Bestätigung konnte nicht vorbereitet werden.');
        if (!this.syncStatus.isCentrallyReported(failure)) {
          this.toast.error('Bestätigung konnte nicht vorbereitet werden.', failure.message);
        }
        return;
      }
      this.toast.info('Bestätigung wurde für den E-Mail-Versand vorbereitet.');
    } catch (cause: unknown) {
      const failure =
        cause instanceof Error
          ? cause
          : new Error('Die Bestätigung konnte nicht vorbereitet werden.');
      if (!this.syncStatus.isCentrallyReported(failure)) {
        this.toast.error('Bestätigung konnte nicht vorbereitet werden.', failure.message);
      }
    } finally {
      this.isSendingEmail.set(false);
    }
  }
}
